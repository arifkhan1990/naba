# NABA demo-store storefront image: Vite build served by nginx, /api proxied
# to the compose "api" service.
FROM node:22-alpine AS build
WORKDIR /web

COPY examples/demo-store/apps/web/package.json examples/demo-store/apps/web/package-lock.json ./
RUN npm ci

COPY examples/demo-store/apps/web/ ./
# Same-origin API by default so nginx proxies /api to the api service.
# Override at build time for a standalone CDN deployment:
#   docker build -f deploy/web.Dockerfile --build-arg VITE_API_BASE=https://api.example.com .
ARG VITE_API_BASE=""
ENV VITE_API_BASE=${VITE_API_BASE}
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
