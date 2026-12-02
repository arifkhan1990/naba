import type { RouteDefinition } from "@nabasolution/core";

export interface CompiledRoute {
  method: RouteDefinition["method"];
  path: string;
  pattern: RegExp;
  keys: string[];
  handler: RouteDefinition["handler"];
}

export class Router {
  private readonly routes: CompiledRoute[] = [];

  add(route: RouteDefinition): void {
    const keys: string[] = [];
    const segments = route.path.split("/").filter(Boolean);
    const patternSource = segments
      .map((segment) => {
        if (segment.startsWith(":")) {
          keys.push(segment.slice(1));
          return "([^/]+)";
        }
        return escapeRegExp(segment);
      })
      .join("/");
    this.routes.push({
      method: route.method,
      path: route.path,
      pattern: new RegExp(`^/${patternSource}/?$`),
      keys,
      handler: route.handler
    });
  }

  match(
    method: string,
    pathname: string
  ): { route: CompiledRoute; params: Record<string, string> } | undefined {
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const match = route.pattern.exec(pathname);
      if (!match) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((key, index) => {
        const raw = match[index + 1];
        if (raw !== undefined) {
          try {
            params[key] = decodeURIComponent(raw);
          } catch {
            // Malformed percent-encoding should be a normal not-found path,
            // never an unhandled 500.
            params[key] = raw;
          }
        }
      });
      return { route, params };
    }
    return undefined;
  }

  list(): Array<{ method: string; path: string }> {
    return this.routes.map((route) => ({ method: route.method, path: route.path }));
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
