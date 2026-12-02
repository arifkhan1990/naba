import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  createLogger,
  EventBus,
  getCountry,
  getRegistry,
  NabaError,
  normalizeTenantId
} from "@nabasolution/core";
import type {
  Logger,
  ModuleContext,
  NabaConfig,
  NabaModule,
  NabaRequest,
  RouteDefinition,
  ServiceRegistry
} from "@nabasolution/core";
import { AuditLogger } from "./audit.js";
import type { AuditEntry, AuditSink } from "./audit.js";
import { MetricsRegistry } from "./metrics.js";
import { FixedWindowRateLimiter } from "./rate-limit.js";
import type { RateLimiter } from "./rate-limit.js";
import { Router } from "./router.js";
import {
  clientKeyFromHeaders,
  finalizeResponse,
  isExemptPath,
  normalizePath,
  REQUEST_ID_HEADER,
  resolveRequestId
} from "./security.js";
import { ServiceContainer } from "./services.js";

export interface CreateAppOptions {
  config: NabaConfig;
  modules: NabaModule[];
  logger?: Logger;
  /**
   * Optional authorization hook, called before rate limiting and route
   * dispatch for every non-public request. Throw `NabaError` (401/403) to
   * reject. Not enabled by default; public storefront routes stay open.
   */
  authorize?: (request: Request) =>
    | void
    | Record<string, unknown>
    | Promise<void | Record<string, unknown>>;
  /**
   * Optional shared rate limiter (e.g. Postgres-backed). Replaces the in-memory
   * fixed-window limiter; `runtime.rateLimit` still supplies exemptions and
   * proxy trust. Sync and async consume() implementations are supported.
   */
  rateLimiter?: RateLimiter;
  /**
   * Optional audit destination (e.g. Postgres-backed). Replaces the file sink;
   * `runtime.auditLog` is ignored when this is set. The runtime flushes and
   * closes it on app close.
   */
  auditSink?: AuditSink;
}

export interface NabaApp {
  handle(request: Request): Promise<Response>;
  listen(port?: number, host?: string): Promise<{ url: string; close(): Promise<void> }>;
  close(): Promise<void>;
  readonly services: ServiceRegistry;
  readonly routes: Array<{ method: string; path: string }>;
}

/**
 * Runtime-local extension of `NabaRequest`.
 *
 * Core declares `requestId`, `tenantId` and `clientKey` as optional; the runtime
 * always populates them. Handlers can use the exported `routeContext(ctx)`
 * helper (or cast) to get the narrowed, required fields. Existing handlers
 * typed as `NabaRequest` keep compiling unchanged.
 */
export interface NabaRouteContext extends NabaRequest {
  requestId: string;
  clientKey: string;
  tenantId: string;
}

/** Alias matching the v0.2 closure document's suggested name. */
export type RuntimeRequestContext = NabaRouteContext;

/** Re-type a handler's `NabaRequest` so runtime fields are required. */
export function routeContext(context: NabaRequest): NabaRouteContext {
  return context as NabaRouteContext;
}

export function json(data: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/json; charset=utf-8");
  }
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function problem(
  status: number,
  code: string,
  message: string,
  details?: unknown
): Response {
  return json(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status }
  );
}

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const DEFAULT_EXEMPT_PATHS = ["/api/health", "/metrics", "/"] as const;
const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

class NabaApplication implements NabaApp {
  readonly services = new ServiceContainer();
  readonly events = new EventBus();
  readonly routes: Array<{ method: string; path: string }> = [];

  private readonly config: NabaConfig;
  private readonly modules: NabaModule[];
  private readonly logger: Logger;
  private readonly router = new Router();
  private readonly startedAt = Date.now();
  private readonly metrics = new MetricsRegistry();
  private readonly metricsEnabled: boolean;
  private readonly rateLimiter: RateLimiter | undefined;
  private readonly rateLimitExemptPaths: string[] = [...DEFAULT_EXEMPT_PATHS];
  private readonly trustProxy: boolean;
  private readonly auditPath: string | undefined;
  private readonly injectedAuditSink: AuditSink | undefined;
  private readonly authorizeHook:
    | ((request: Request) => void | Record<string, unknown> | Promise<void | Record<string, unknown>>)
    | undefined;
  private audit: AuditSink | undefined;
  private initPromise: Promise<void> | undefined;
  private started = false;
  private registered = false;
  private server: Server | undefined;
  private stopped = false;

  constructor(options: CreateAppOptions) {
    this.config = options.config;
    this.modules = options.modules;
    this.logger = options.logger ?? createLogger();
    this.metricsEnabled = options.config.runtime?.metrics !== false;
    this.trustProxy = options.config.runtime?.rateLimit?.trustProxy === true;

    const rateLimit = options.config.runtime?.rateLimit;
    if (rateLimit) {
      this.rateLimitExemptPaths.push(...(rateLimit.exemptPaths ?? []));
    }

    if (options.rateLimiter) {
      this.rateLimiter = options.rateLimiter;
    } else if (rateLimit) {
      try {
        this.rateLimiter = new FixedWindowRateLimiter({
          windowMs: rateLimit.windowMs,
          max: rateLimit.max
        });
      } catch (error) {
        throw new NabaError(
          "INVALID_CONFIG",
          error instanceof Error ? error.message : "Invalid runtime.rateLimit configuration",
          { status: 500 }
        );
      }
    }

    this.auditPath = resolveAuditPath(options.config.runtime?.auditLog);
    this.injectedAuditSink = options.auditSink;
    this.authorizeHook = options.authorize;
    this.registerBuiltinRoutes();
  }

  private registerBuiltinRoutes(): void {
    this.addRoute({
      method: "GET",
      path: "/api/health",
      handler: () =>
        json({
          status: "ok",
          app: this.config.app.name,
          version: this.config.app.version ?? "0.1.0",
          country: this.config.country.primary,
          uptimeMs: Date.now() - this.startedAt,
          modules: this.modules.map((module) => module.name)
        })
    });

    this.addRoute({
      method: "GET",
      path: "/api/meta",
      handler: () => {
        const country = getCountry(this.config.country.primary);
        const registry = getRegistry();
        const providerOptions = (kind: "payment" | "shipping" | "sms" | "email", ids: string[]) =>
          ids.map((id) => ({ id, label: registry.getProvider(id, kind)?.label ?? id }));
        return json({
          app: {
            name: this.config.app.name,
            environment: this.config.app.environment ?? "development"
          },
          country: {
            code: this.config.country.primary,
            supported: this.config.country.supported ?? [this.config.country.primary],
            ...(country
              ? {
                  name: country.name,
                  flag: country.flag,
                  currency: country.currency,
                  locale: country.locale,
                  timezone: country.timezone,
                  phonePrefix: country.phonePrefix,
                  postalCode: country.postalCode,
                  tax: country.tax
                }
              : {})
          },
          frontend: this.config.frontend ?? { framework: "none" },
          database: this.config.database ?? { provider: "memory" },
          architecture: this.config.architecture ?? "modular-monolith",
          integrations: this.config.integrations,
          providers: {
            payments: providerOptions("payment", this.config.integrations.payments),
            shipping: providerOptions("shipping", this.config.integrations.shipping),
            sms: providerOptions("sms", this.config.integrations.sms ?? []),
            email: providerOptions("email", this.config.integrations.email ?? [])
          },
          modules: this.modules.map((module) => module.name)
        });
      }
    });

    this.addRoute({
      method: "GET",
      path: "/api/routes",
      handler: () => json({ routes: this.router.list() })
    });

    if (this.metricsEnabled) {
      this.addRoute({
        method: "GET",
        path: "/metrics",
        handler: () =>
          new Response(this.metrics.render(this.uptimeSeconds()), {
            status: 200,
            headers: {
              "content-type": "text/plain; version=0.0.4; charset=utf-8",
              "cache-control": "no-store"
            }
          })
      });
    }
  }

  private addRoute(route: RouteDefinition): void {
    this.router.add(route);
    this.routes.push({ method: route.method, path: route.path });
  }

  private initialize(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initializeAll();
    }
    return this.initPromise;
  }

  private async initializeAll(): Promise<void> {
    if (this.injectedAuditSink) {
      // Injected sink wins over runtime.auditLog.
      this.audit = this.injectedAuditSink;
    } else if (this.auditPath && !this.audit) {
      try {
        this.audit = await AuditLogger.create(this.auditPath);
      } catch (error) {
        throw new NabaError(
          "AUDIT_LOG_UNAVAILABLE",
          `Could not initialize audit log at ${this.auditPath}`,
          {
            status: 500,
            details: { path: this.auditPath, reason: error instanceof Error ? error.message : String(error) }
          }
        );
      }
    }
    await this.initializeModules();
  }

  private async initializeModules(): Promise<void> {
    const context: ModuleContext = {
      config: this.config,
      events: this.events,
      logger: this.logger,
      services: this.services,
      addRoute: (route) => this.addRoute(route)
    };

    for (const module of this.modules) {
      try {
        await module.register(context);
        this.logger.debug("module registered", { module: module.name });
      } catch (error) {
        this.logger.error("module registration failed", {
          module: module.name,
          error: error instanceof Error ? error.message : String(error)
        });
        throw error;
      }
    }
    this.registered = true;
  }

  async handle(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
    const clientKey = clientKeyFromHeaders(request.headers, this.trustProxy);
    let tenantId = tenantFromHeaders(this.config, request.headers);
    const url = new URL(request.url);
    const pathname = url.pathname;
    const started = performance.now();
    let response: Response | undefined;

    try {
      await this.initialize();

      // Rate-limit first so unauthenticated floods do not bypass the limiter
      // (authorization failures must consume quota too).
      response = await this.checkRateLimit(request.method, pathname, clientKey);

      if (!response) {
        const principal = await this.runAuthorization(request, pathname);
        if (principal && typeof principal["tenantId"] === "string") {
          tenantId = normalizeTenantId(principal["tenantId"]);
        }
      }

      if (!response) {
        const declared = Number(request.headers.get("content-length") ?? "0");
        if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
          response = problem(413, "PAYLOAD_TOO_LARGE", "Request body exceeds 5 MB");
        }
      }

      if (!response) {
        response = await this.dispatch(request, requestId, clientKey, tenantId);
      }
    } catch (error) {
      response = this.toErrorResponse(error);
    }

    const durationMs = performance.now() - started;
    this.recordRequestMetrics(pathname, response.status, durationMs);
    if (STATE_CHANGING_METHODS.has(request.method)) {
      this.recordAudit({
        timestamp: new Date().toISOString(),
        requestId,
        method: request.method,
        path: pathname,
        status: response.status,
        durationMs: roundMs(durationMs),
        clientKey,
        tenantId
      });
    }
    return finalizeResponse(response, requestId);
  }

  /**
   * Optional enforcement hook. Public routes, metrics, health/meta, CORS
   * preflights, auth token/verify and webhook callbacks are never gated.
   */
  private async runAuthorization(
    request: Request,
    pathname: string
  ): Promise<void | Record<string, unknown>> {
    if (!this.authorizeHook) return;
    if (isAuthorizationExempt(request.method, pathname)) return;
    try {
      return await this.authorizeHook(request);
    } catch (error) {
      // Authorization primitives should surface as 401/403 even when the hook
      // forgot to set a status on its NabaError.
      if (error instanceof NabaError) {
        const status =
          error.code === "UNAUTHORIZED" ? 401 : error.code === "FORBIDDEN" ? 403 : error.status;
        if (status !== error.status) {
          throw new NabaError(error.code, error.message, { status, details: error.details });
        }
      }
      throw error;
    }
  }

  /**
   * Returns a 429 response when the client is over its window, otherwise
   * undefined. OPTIONS preflights and exempt paths never consume quota.
   */
  private async checkRateLimit(
    method: string,
    pathname: string,
    clientKey: string
  ): Promise<Response | undefined> {
    if (!this.rateLimiter) return undefined;
    if (method === "OPTIONS") return undefined;
    if (isExemptPath(pathname, this.rateLimitExemptPaths)) return undefined;

    const decision = await this.rateLimiter.consume(clientKey);
    if (decision.allowed) return undefined;

    this.metrics.recordRateLimited();
    const response = problem(429, "RATE_LIMITED", "Too many requests", {
      retryAfter: decision.retryAfter
    });
    response.headers.set("retry-after", String(decision.retryAfter));
    return response;
  }

  private async dispatch(
    request: Request,
    requestId: string,
    clientKey: string,
    tenantId: string
  ): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }

    if (url.pathname === "/" && request.method === "GET") {
      return new Response(this.indexHtml(), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" }
      });
    }

    const matched = this.router.match(request.method, url.pathname);
    if (!matched) {
      return problem(404, "ROUTE_NOT_FOUND", `No route for ${request.method} ${url.pathname}`);
    }

    const context: NabaRouteContext = {
      request,
      params: matched.params,
      query: url.searchParams,
      services: this.services,
      requestId,
      clientKey,
      tenantId,
      json: async <T = unknown>() => {
        try {
          return (await request.clone().json()) as T;
        } catch {
          throw new NabaError("INVALID_JSON", "Request body must be valid JSON", { status: 400 });
        }
      }
    };

    return matched.route.handler(context);
  }

  private recordRequestMetrics(pathname: string, status: number, durationMs: number): void {
    // Scrapes are excluded so the counters describe real traffic, not the
    // monitor. The endpoint itself is still CORS/security-headered.
    if (normalizePath(pathname) === "/metrics") return;
    this.metrics.recordRequest();
    this.metrics.recordResponse(status, durationMs);
  }

  private recordAudit(entry: AuditEntry): void {
    if (!this.audit) return;
    try {
      const result = this.audit.record(entry) as unknown;
      if (result && typeof (result as { then?: unknown }).then === "function") {
        void (result as Promise<unknown>).catch((error: unknown) => {
          this.logger.error("audit sink record failed", {
            error: error instanceof Error ? error.message : String(error)
          });
        });
      }
    } catch (error) {
      this.logger.error("audit sink record failed", {
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  private uptimeSeconds(): number {
    return (Date.now() - this.startedAt) / 1000;
  }

  private toErrorResponse(error: unknown): Response {
    if (error instanceof NabaError) {
      return problem(error.status, error.code, error.message, error.details);
    }
    this.logger.error("unhandled request error", {
      error: error instanceof Error ? error.message : String(error)
    });
    return problem(500, "INTERNAL_ERROR", "An unexpected error occurred");
  }

  private indexHtml(): string {
    const name = escapeHtml(this.config.app.name);
    const country = escapeHtml(this.config.country.primary);
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${name} · NABA</title>
  <style>
    :root { color-scheme: dark; --bg:#070b12; --panel:#0f1724; --text:#e8f0ff; --muted:#8ba0bd; --accent:#39e0b0; }
    * { box-sizing: border-box; }
    body { margin:0; min-height:100vh; display:grid; place-items:center; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: radial-gradient(60% 60% at 50% 0%, #10253b 0%, var(--bg) 70%); color:var(--text); }
    main { width:min(620px, 92vw); background:linear-gradient(180deg,#0f1b2b,#0a111c); border:1px solid #1d2f46; border-radius:20px; padding:36px; box-shadow:0 30px 80px rgba(0,0,0,.5); }
    .badge { display:inline-flex; gap:8px; align-items:center; font-size:12px; letter-spacing:.12em; text-transform:uppercase; color:var(--accent); border:1px solid #1f5a4a; background:#0b2a23; padding:6px 10px; border-radius:999px; }
    h1 { font-size:34px; margin:18px 0 6px; letter-spacing:-.03em; }
    p { color:var(--muted); line-height:1.6; margin:0 0 22px; }
    .links { display:flex; flex-wrap:wrap; gap:10px; }
    a { color:var(--text); text-decoration:none; border:1px solid #24405e; background:#101c2c; padding:10px 14px; border-radius:10px; font-size:14px; }
    a:hover, a:focus-visible { border-color:var(--accent); outline:none; }
    code { color:var(--accent); background:#0b2a23; padding:2px 6px; border-radius:6px; }
    footer { margin-top:26px; color:#61748e; font-size:12px; }
  </style>
</head>
<body>
  <main>
    <span class="badge">NABA runtime · ${country}</span>
    <h1>${name}</h1>
    <p>Your generated application is running. Explore the JSON API or open the React storefront in <code>apps/web</code>.</p>
    <div class="links">
      <a href="/api/health">Health</a>
      <a href="/api/meta">Meta</a>
      <a href="/api/catalog">Catalog</a>
      <a href="/api/routes">Routes</a>
    </div>
    <footer>NABA v0.1 · modular monolith · country-aware</footer>
  </main>
</body>
</html>`;
  }

  async listen(port?: number, host?: string): Promise<{ url: string; close(): Promise<void> }> {
    await this.initialize();
    if (!this.started) {
      for (const module of this.modules) {
        await module.start?.();
      }
      this.started = true;
    }

    const listenPort = port ?? this.config.runtime?.port ?? 3000;
    const listenHost = host ?? this.config.runtime?.host ?? "127.0.0.1";

    this.server = createServer((req, res) => {
      void this.handleNodeRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(listenPort, listenHost, () => resolve());
    });

    const address = this.server.address();
    const actualPort = typeof address === "object" && address ? address.port : listenPort;
    const displayHost = listenHost === "0.0.0.0" || listenHost === "127.0.0.1" ? "localhost" : listenHost;
    return { url: `http://${displayHost}:${actualPort}`, close: () => this.close() };
  }

  private async handleNodeRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const headers = nodeHeaders(req);

      // Reject declared-oversized bodies before buffering anything. Draining the
      // request (rather than destroying the socket) keeps the 413 deliverable.
      const declared = Number(req.headers["content-length"] ?? "0");
      if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
        req.resume();
        await this.rejectNodeRequest(req, res, headers, 413, "PAYLOAD_TOO_LARGE", "Request body exceeds 5 MB");
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let tooLarge = false;
      for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buffer.length;
        if (totalBytes > MAX_BODY_BYTES) {
          // Stop buffering but finish reading so the response can be flushed.
          tooLarge = true;
          chunks.length = 0;
          continue;
        }
        if (!tooLarge) chunks.push(buffer);
      }

      if (tooLarge) {
        await this.rejectNodeRequest(req, res, headers, 413, "PAYLOAD_TOO_LARGE", "Request body exceeds 5 MB");
        return;
      }

      const method = req.method ?? "GET";
      const hasBody = method !== "GET" && method !== "HEAD" && chunks.length > 0;
      const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, {
        method,
        headers,
        ...(hasBody ? { body: new Uint8Array(Buffer.concat(chunks)) } : {})
      });

      const response = await this.handle(request);
      await this.writeNodeResponse(res, response);
    } catch (error) {
      this.logger.error("node request failed", {
        error: error instanceof Error ? error.message : String(error)
      });
      const response = finalizeResponse(
        problem(500, "INTERNAL_ERROR", "Request failed"),
        resolveRequestId(null)
      );
      if (!res.headersSent) {
        await this.writeNodeResponse(res, response);
      } else {
        res.end();
      }
    }
  }

  /**
   * Oversized bodies are rejected in the node adapter before a Request can be
   * built. They still go through rate limiting, metrics, audit and the same
   * header finalizer as every other response.
   */
  private async rejectNodeRequest(
    req: IncomingMessage,
    res: ServerResponse,
    headers: Headers,
    status: number,
    code: string,
    message: string
  ): Promise<void> {
    const method = req.method ?? "GET";
    const pathname = (req.url ?? "/").split("?")[0] || "/";
    const requestId = resolveRequestId(headers.get(REQUEST_ID_HEADER));
    const clientKey = clientKeyFromHeaders(headers, this.trustProxy);
    let tenantId = tenantFromHeaders(this.config, headers);
    const started = performance.now();

    let response: Response | undefined;
    response = await this.checkRateLimit(method, pathname, clientKey);

    if (!response) {
      try {
        // Authorization still applies to oversized requests. The body is not
        // available (and must not be buffered), so the hook only sees metadata.
        const authHeaders = new Headers();
        headers.forEach((value, key) => {
          if (key === "content-length" || key === "transfer-encoding") return;
          authHeaders.set(key, value);
        });
        const authRequest = new Request(
          `http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`,
          { method, headers: authHeaders }
        );
        const principal = await this.runAuthorization(authRequest, pathname);
        if (principal && typeof principal["tenantId"] === "string") {
          tenantId = normalizeTenantId(principal["tenantId"]);
        }
      } catch (error) {
        response = this.toErrorResponse(error);
      }
    }

    if (!response) response = problem(status, code, message);

    const durationMs = performance.now() - started;
    this.recordRequestMetrics(pathname, response.status, durationMs);
    if (STATE_CHANGING_METHODS.has(method)) {
      this.recordAudit({
        timestamp: new Date().toISOString(),
        requestId,
        method,
        path: pathname,
        status: response.status,
        durationMs: roundMs(durationMs),
        clientKey,
        tenantId
      });
    }
    await this.writeNodeResponse(res, finalizeResponse(response, requestId));
  }

  private async writeNodeResponse(res: ServerResponse, response: Response): Promise<void> {
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });
    res.writeHead(response.status, responseHeaders);
    const body = Buffer.from(await response.arrayBuffer());
    res.end(body.length > 0 ? body : undefined);
  }

  async close(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => resolve());
      });
      this.server = undefined;
    }
    if (this.registered) {
      for (const module of [...this.modules].reverse()) {
        await module.stop?.();
      }
      this.started = false;
      this.registered = false;
    }
    const sink = this.audit ?? this.injectedAuditSink;
    this.audit = undefined;
    if (sink) {
      try {
        await sink.flush();
      } finally {
        await sink.close();
      }
    }
  }
}

function resolveAuditPath(configured: string | false | undefined): string | undefined {
  if (configured === false) return undefined;
  if (typeof configured === "string" && configured.trim()) return configured.trim();
  const fromEnv = process.env.NABA_AUDIT_LOG?.trim();
  return fromEnv ? fromEnv : undefined;
}

const TENANT_HEADER = "x-naba-tenant";
const AUTH_EXEMPT_PATHS = new Set(["/", "/api/health", "/api/meta", "/metrics"]);

/**
 * Authorization is never required for the landing page, probes, metrics,
 * preflights, token/verify endpoints or inbound webhook callbacks.
 */
function isAuthorizationExempt(method: string, pathname: string): boolean {
  if (method === "OPTIONS") return true;
  const path = normalizePath(pathname);
  if (AUTH_EXEMPT_PATHS.has(path)) return true;
  return (
    path === "/api/auth" ||
    path.startsWith("/api/auth/") ||
    path === "/api/webhooks" ||
    path.startsWith("/api/webhooks/")
  );
}

/**
 * Derive the tenant for this request.
 *
 * The tenant header is a development/integration convenience only. Production
 * ignores it unless NABA_ALLOW_TENANT_HEADER=1 is explicitly set (for
 * deployments where a trusted gateway sets it). x-forwarded-* is never used.
 */
function tenantFromHeaders(config: NabaConfig, headers: Headers): string {
  if (process.env.NABA_ALLOW_TENANT_HEADER !== "1") return normalizeTenantId(undefined);
  return normalizeTenantId(headers.get(TENANT_HEADER));
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function nodeHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) headers.set(key, value.join(", "));
    else headers.set(key, value);
  }
  if (!headers.has("x-real-ip") && req.socket.remoteAddress) {
    headers.set("x-real-ip", req.socket.remoteAddress);
  }
  if (req.socket.remoteAddress) {
    // Always overwrite: rate limiting must never trust a client-supplied value.
    headers.set("x-naba-remote-address", req.socket.remoteAddress);
  }
  return headers;
}

export function createApp(options: CreateAppOptions): NabaApp {
  if (!options.config?.app?.name) {
    throw new NabaError("INVALID_CONFIG", "config.app.name is required", { status: 500 });
  }
  if (!Array.isArray(options.modules)) {
    throw new NabaError("INVALID_CONFIG", "modules must be an array", { status: 500 });
  }
  return new NabaApplication(options);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
