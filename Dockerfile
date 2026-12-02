# syntax=docker/dockerfile:1.7
#
# NABA demo-store API image (slim).
#
# Build:  docker build -t naba-api .
# Run:    docker run --rm -p 3000:3000 \
#           -e NABA_AUTH_SECRET="$(openssl rand -hex 32)" \
#           -v naba-data:/data naba-api
#
# Base images are pinned to multi-arch index digests. Tag comments are kept for
# humans; update both together. Digests were read from the Docker Hub registry
# (`Docker-Content-Digest`, cross-checked with `sha256sum` of the index body);
# `docker buildx imagetools inspect` is the equivalent when buildx is available.
#
# Build stage compiles the demo-store dependency closure. Runtime stage ships
# only a production `pnpm deploy` of examples/demo-store (no dev dependencies,
# no workspace sources), running as uid 10001 with state/audit under /data.

# node:22-bookworm-slim
FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Keep the package manager version in sync with package.json#packageManager.
RUN corepack enable && corepack prepare pnpm@10.33.2 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY examples ./examples

RUN pnpm install --frozen-lockfile
# Build only the demo-store dependency closure. The full workspace build and
# test suite is enforced by CI (`pnpm build`); limiting the image build keeps
# unrelated workstream packages and CLI/e2e tooling out of the production
# artifact and avoids blocking image builds on unrelated compile errors.
RUN pnpm -r --filter 'demo-store...' build

# `--legacy` is required because this workspace does not set
# inject-workspace-packages=true. It produces a self-contained directory with
# real copies of workspace packages and production-only dependencies (verified
# by running health/metrics from this layout before wiring it into the image).
# `dist` is gitignored, so copy the compiled output in explicitly and drop the
# remaining source/UI/docs files.
RUN pnpm --filter demo-store deploy --prod --legacy /opt/naba \
  && cp -a /app/examples/demo-store/dist /opt/naba/dist \
  && rm -rf /opt/naba/src /opt/naba/test /opt/naba/apps /opt/naba/.naba \
            /opt/naba/README.md /opt/naba/tsconfig.json \
            /opt/naba/naba.config.ts /opt/naba/.env.example

# The official Node alpine binary ships ~16 MB of debug symbols. Strip them in
# a throwaway stage so the final image only carries the runtime executable.
# node:22-alpine
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS node-runtime
RUN apk add --no-cache binutils \
  && strip --strip-all /usr/local/bin/node

# alpine:3.24
FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS runtime
ENV NODE_ENV=production
ENV NABA_ENV=production
ENV PORT=3000
ENV NABA_DATA_DIR=/data
ENV NABA_AUDIT_LOG=/data/audit.jsonl

# Runtime needs the `node` binary only (no npm/corepack/yarn), plus musl C++
# support for Node and CA roots for outbound HTTPS (OIDC JWKS/providers).
RUN apk add --no-cache libstdc++ ca-certificates \
  && addgroup -S -g 10001 naba \
  && adduser -S -u 10001 -G naba -h /app -s /sbin/nologin naba \
  && mkdir -p /app /data \
  && chown -R naba:naba /app /data

COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node

WORKDIR /app
COPY --from=build --chown=naba:naba /opt/naba ./

USER naba
EXPOSE 3000
# PGlite/file state and audit logs live on the volume.
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/src/server.js"]
