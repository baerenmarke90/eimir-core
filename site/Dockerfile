# syntax=docker/dockerfile:1.7
# Static eimir.de main site. Build context: the repository root (a Git URL works).
#   docker build -f site/Dockerfile -t eimir-site .
# The build uses --production, so it fails while the imprint still has [[PLACEHOLDER]] markers.

# The product preview: the real Web app on recorded demo data (web/preview).
FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS preview

WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/tsconfig.json web/tsconfig.app.json web/tsconfig.node.json web/vite.config.ts web/vite.preview.config.ts ./
COPY web/src src
COPY web/preview preview
RUN npm run build:preview

FROM python:3.15.3-slim@sha256:0f67aa500f18586fe4e9bb124c4431661e28e5254fddab76027fc8b8fc751b8a AS build

WORKDIR /src
COPY site site
COPY tools/site tools/site
COPY web/public/fonts web/public/fonts
COPY web/public/identity/favicon/light.png web/public/identity/favicon/light.png
COPY web/public/identity/favicon/dark.png web/public/identity/favicon/dark.png
COPY web/public/identity/app-icon-light.png web/public/identity/app-icon-light.png
COPY web/public/identity/app-icon-dark.png web/public/identity/app-icon-dark.png
COPY web/public/apple-touch-icon.png web/public/apple-touch-icon.png
COPY docs/assets/site docs/assets/site
COPY --from=preview /app/dist-preview web/dist-preview
RUN python tools/site/build_main_site.py --production

FROM ghcr.io/nginx/nginx-unprivileged:1.31.11@sha256:5eaa31d10e7c17074c2d5ab0fe71e7a232682ed896e5f909905343b9a3a1ea64

COPY site/nginx.conf /etc/nginx/conf.d/default.conf
COPY site/security-headers.conf /etc/nginx/security-headers.conf
COPY site/security-headers-preview.conf /etc/nginx/security-headers-preview.conf
COPY --from=build /src/site/dist /usr/share/nginx/html

EXPOSE 8080
