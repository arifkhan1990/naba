# NABA deployment assets

Everything here is owned by the DevOps workstream.

| Path | Purpose |
| --- | --- |
| `../Dockerfile` | Slim multi-stage API image: workspace install, demo-store dependency build, production `pnpm deploy` (uid 10001, `/data` volume) |
| `web.Dockerfile` | Vite storefront build served by nginx |
| `nginx.conf` | SPA fallback, `/api` reverse proxy, security headers |
| `../docker-compose.yml` | Local `api` + `web` stack, named data volume, optional PostgreSQL profile |
| `helm/naba` | Kubernetes chart (deployment, service, ingress, configmap, secret, HPA, PVC, probes) |

## Docker Compose

`NABA_AUTH_SECRET` is required. Compose fails fast instead of starting a
production API with a placeholder signing key:

```bash
# local stack on :8080 (web) and :3000 (api)
NABA_AUTH_SECRET="$(openssl rand -hex 32)" docker compose up --build

curl -fsS http://localhost:3000/api/health
curl -fsS http://localhost:3000/metrics | head
```

`examples/demo-store` uses embedded PostgreSQL (PGlite) under
`NABA_DATA_DIR=/data`; the `naba-data` volume keeps orders, stock, payments
and journals across restarts. `NABA_AUDIT_LOG=/data/audit.jsonl` persists
audit lines.

To use a real PostgreSQL server, uncomment `DATABASE_URL` in
`docker-compose.yml` and either start the `postgres` profile or point at an
external server:

```bash
docker compose --profile postgres up --build
```

## Slim API image

The build stage installs the whole pnpm workspace and compiles the
`demo-store` dependency closure. The full workspace build/test gate belongs to
CI; the image only compiles what the demo server imports, so unrelated
CLI/e2e/integration packages cannot break production image builds.

The runtime stage contains only the output of:

```bash
pnpm --filter demo-store deploy --prod --legacy /opt/naba
```

`--legacy` is required because this workspace does not set
`inject-workspace-packages=true`. The deploy directory contains real copies of
the `@nabasolution/*` workspace packages and production-only dependencies. `dist` is
gitignored, so the compiled demo server is copied in explicitly and the
remaining `src/`, tests, web app and README are removed.

The final base is `alpine:3.24` with `libstdc++` and `ca-certificates`; the
`node` binary is copied from a throwaway `node:22-alpine` stage after
`strip --strip-all` removes ~16 MB of debug symbols. npm, npx, yarn and corepack
are not present because the container never installs anything at startup. Keep
the non-root user (10001), `/data`, `NABA_DATA_DIR`, `NABA_AUDIT_LOG`,
`NABA_ENV=production` and the `/api/health` healthcheck when customising it.

Measured locally (same source, uncompressed `docker image inspect` sizes):

| Image | Size |
| --- | --- |
| previous runtime layout | 314,789,859 bytes (~300 MiB) |
| slim runtime layout (digest-pinned) | 154,750,395 bytes (~147.6 MiB) |

## Pinned base images

All Docker base images are pinned to multi-arch index digests in
`Dockerfile`; the human tag is kept in a comment. Update the tag and digest
together.

| Tag | Digest |
| --- | --- |
| `node:22-bookworm-slim` | `sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb` |
| `node:22-alpine` | `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a` |
| `alpine:3.24` | `sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf` |

Verify a digest before changing it:

```bash
docker buildx imagetools inspect node:22-bookworm-slim
# without buildx, inspect the platform manifest and registry header:
docker manifest inspect --verbose node:22-bookworm-slim
# registry-level index digest (Docker Hub example):
TOKEN=$(curl -fsSL "https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull" \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -fsSI -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.oci.image.index.v1+json" \
  "https://registry-1.docker.io/v2/library/node/manifests/22-bookworm-slim" \
  | grep -i docker-content-digest
```

Digest pins are supply-chain inputs, not secrets. The CI image build uses the
same pinned `Dockerfile`.

## SBOM

CI job **Image build + CycloneDX SBOM** builds `naba-api:slim` and runs
`anchore/sbom-action@v0` with `format: cyclonedx-json`, writing
`artifacts/sbom/naba-api.cdx.json` and uploading it as the `sbom-naba-api`
artifact (14-day retention).

Locally, use the best-effort generator (it refuses to write fake output):

```bash
node scripts/sbom.mjs
# requires syft on PATH, or Docker Desktop's `docker sbom` plugin
# output: artifacts/sbom/naba-api.cdx.json
```

Inspect the result with any CycloneDX viewer, or verify component names:

```bash
python3 -c 'import json;d=json.load(open("artifacts/sbom/naba-api.cdx.json"));print(d["bomFormat"],d["specVersion"],len(d.get("components",[])))'
```

## OIDC / admin auth

Non-secret OIDC settings are passed as ordinary env vars when the generated
server supports admin guards:

| Variable | Purpose |
| --- | --- |
| `NABA_OIDC_ISSUER` | Expected token issuer |
| `NABA_OIDC_AUDIENCE` | Expected audience |
| `NABA_OIDC_JWKS_URI` | JWKS endpoint |
| `NABA_OIDC_TENANT_CLAIM` | Optional custom tenant claim path |
| `NABA_REQUIRE_ADMIN_AUTH` | `1` enables admin guards on admin routes |

No OIDC secret is required: verification uses the public JWKS. The generated
server refuses to start when only some of `NABA_OIDC_ISSUER`,
`NABA_OIDC_AUDIENCE` and `NABA_OIDC_JWKS_URI` are set; provide all three or
none. The HMAC `/api/auth/token` endpoint remains a development/local
convenience; production OIDC deployments should not rely on it.
`NABA_AUTH_SECRET` is still required to boot in production because the auth
module initialises unconditionally.

## Single-writer and multi-replica warning

- PGlite is a single-process embedded database. Never mount one PGlite data
  directory into two running API replicas.
- With `DATABASE_URL` pointing at a real PostgreSQL server, the Postgres
  runtime opens a writer lease (`singleWriter` defaults to `true`). A second
  live writer fails with `STORE_WRITER_LEASE_HELD` rather than risking
  double-seeded stock or split-brain state.
- A ReadWriteOnce PVC also prevents safe multi-replica scheduling in most
  clusters. Do not enable HPA with more than one replica unless the volume is
  RWX/removed and a shared state store is in use.
- Multi-replica stock safety is **not** claimed. Treat the API as a single
  writer for commerce state; scale reads/edge capacity separately if needed.

## Kubernetes (Helm)

```bash
helm lint deploy/helm/naba --set auth.secret="$(openssl rand -hex 32)"
helm upgrade --install naba deploy/helm/naba \
  --namespace naba --create-namespace \
  --set image.repository=ghcr.io/acme/naba-api \
  --set image.tag=0.3.0 \
  --set image.digest=sha256:REPLACE_WITH_PUSHED_IMAGE_DIGEST \
  --set auth.secret="$(openssl rand -hex 32)" \
  --set oidc.issuer=https://issuer.example \
  --set oidc.audience=naba \
  --set oidc.jwksUri=https://issuer.example/.well-known/jwks.json
```

Set `image.digest` to the immutable registry digest after pushing the image
(`docker inspect --format '{{index .RepoDigests 0}}' ghcr.io/acme/naba-api:0.3.0`
or `crane digest ghcr.io/acme/naba-api:0.3.0`). When set, it overrides
`image.tag` and is also recorded as the `naba.dev/image-digest` pod annotation.
Leave it empty to deploy by tag.

- `auth.secret` is required unless `auth.existingSecret` is set. The chart
  deliberately fails to render without one rather than shipping a default.
- `oidc.*` values are non-secret placeholders; they are rendered into the
  ConfigMap only when set. `oidc.requireAdminAuth=true` sets
  `NABA_REQUIRE_ADMIN_AUTH=1`.
- `ingress.enabled=true` exposes the API through the cluster ingress; `/metrics`
  is not exposed by the default ingress rule.
- `persistence.enabled=true` creates a 1Gi PVC and mounts it at `/data`. The PVC
  is annotated `helm.sh/resource-policy: keep`.
- `autoscaling.enabled=true` switches the Deployment to HPA-managed replicas.
  Read the single-writer warning above first.

## Browser E2E (Playwright)

`e2e/` is a separate `@nabasolution/e2e` package using Playwright with Chromium,
Firefox and WebKit. CI installs all three engines and runs each project
separately so one engine failure does not hide the others:

```bash
pnpm build
pnpm --filter @nabasolution/e2e exec playwright install --with-deps chromium firefox webkit
pnpm --filter @nabasolution/e2e exec playwright test --project=chromium --output=test-results/chromium
pnpm --filter @nabasolution/e2e exec playwright test --project=firefox --output=test-results/firefox
pnpm --filter @nabasolution/e2e exec playwright test --project=webkit --output=test-results/webkit
```

On failure, CI uploads `e2e/playwright-report` and `e2e/test-results` (per-engine
outputs under `test-results/<browser>`). The E2E job is independent of the
storefront unit-test job; both must stay green.

## Rollout and rollback

Rollout:

```bash
helm upgrade --install naba deploy/helm/naba -n naba -f values.prod.yaml
kubectl -n naba rollout status deploy/naba
kubectl -n naba port-forward svc/naba 8080:80
curl -fsS http://localhost:8080/api/health
```

Rollback:

```bash
helm -n naba history naba
helm -n naba rollback naba <REVISION>
kubectl -n naba rollout status deploy/naba
```

Docker Compose rollback: `docker compose down` then re-run the stack from the
previous image tag (`image: naba-api:<previous>`), keeping the `naba-data`
volume. The data volume is never removed by `docker compose down` unless
`-v` is passed explicitly.

## CI

`.github/workflows/ci.yml` runs:

1. **Build, unit tests, acceptance** — Node 22 + pnpm install/build/test,
   `pnpm acceptance` (BD + US), `pnpm release:check`.
2. **Storefront unit tests and build** — `npm ci`, `npm test`, `npm run build`.
3. **Browser E2E (Chromium, Firefox, WebKit)** — install all three engines,
   run each `--project`, upload artifacts on failure.
4. **Image build + CycloneDX SBOM** — build `naba-api:slim`, run
   `anchore/sbom-action@v0`, upload `sbom-naba-api` artifact.

No publishing and no secrets are used by CI.
