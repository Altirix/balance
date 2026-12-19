# Balance images. Build context: the repository root.
#   docker compose -f deploy/compose.yaml build
# Targets: api, worker, web. See deploy/README.md.
#
# No Docker daemon was available when this file was written. It was never built. See "Not tested" in
# deploy/README.md.
#
# The base images are pinned by digest (F9). The tag after the name is for people to read, the
# digest is what Docker uses. Update both together, see "Update the pinned images" in
# deploy/README.md.

ARG NODE_IMAGE=node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694
ARG CADDY_IMAGE=caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
# Builds the Caddy of deploy/caddy/go.mod with a patched Go: the official image's binary can lag
# behind Go security releases, which the release image scan refuses. The Caddy version and its
# dependencies are pinned in deploy/caddy/go.mod and go.sum, where Dependabot updates them.
ARG GO_IMAGE=golang:1.27-alpine@sha256:5f45016684b61f62471a0fb44e9f5db16a4583df2cd2897c8e601123415c124d

# ---- pnpm: Node with the pnpm version that package.json pins ("packageManager") ----
FROM ${NODE_IMAGE} AS pnpm
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
COPY package.json ./
RUN corepack enable && pnpm --version

# ---- manifests: every workspace package.json plus the lockfile ----
# pnpm checks the lockfile against all workspace packages, so all manifests must be here, also
# those of tools and tests. They are small. The sources come later, so this layer is cached
# until a dependency changes.
FROM pnpm AS manifests
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/receipt-reader/package.json packages/receipt-reader/
COPY packages/schema/package.json packages/schema/
COPY tests/e2e/package.json tests/e2e/
COPY tests/eval/package.json tests/eval/
COPY tools/ci/package.json tools/ci/
COPY tools/docs/package.json tools/docs/

# ---- dependencies of each app: production only for api and worker (tsx is a dependency) ----
# Dev tools (drizzle-kit and its old esbuild copies) stay out of the images.
FROM manifests AS deps-api
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm-store --filter "@balance/api..."

FROM manifests AS deps-worker
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm-store --filter "@balance/worker..."

FROM manifests AS deps-web
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@balance/web..."

# ---- web build: vite build to apps/web/dist ----
FROM deps-web AS build-web
COPY tsconfig.base.json ./
COPY packages/schema packages/schema
COPY packages/core packages/core
COPY packages/receipt-reader packages/receipt-reader
COPY apps/web apps/web
RUN pnpm --filter @balance/web build

# ---- api: no build step, the API runs TypeScript through tsx (see claude/02-architecture.md) ----
FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production
# Patched Alpine packages, and no package managers at run time: the npm, corepack and yarn of
# the Node image bring their own dependencies, which the image scan reports.
ARG PACKAGES_FRESH
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
COPY --from=deps-api /app /app
COPY tsconfig.base.json /app/
COPY packages/schema /app/packages/schema
COPY packages/core /app/packages/core
COPY apps/api /app/apps/api
# The folder of the filesystem driver (OBJECT_STORAGE_PATH), owned by the app user. A new named
# volume mounted here starts with this owner and mode (deploy/compose.yaml, volume "files").
RUN mkdir -p /var/lib/balance/files \
 && chown node:node /var/lib/balance/files \
 && chmod 700 /var/lib/balance/files
# Code is owned by root and cannot be changed by the app. The app runs as the "node" user.
USER node
WORKDIR /app/apps/api
EXPOSE 8787
CMD ["node", "--import", "tsx", "src/main.ts"]

# ---- worker: same approach. It imports the API store entry, so it needs the API source ----
FROM ${NODE_IMAGE} AS worker
ENV NODE_ENV=production
# Patched Alpine packages, and no package managers at run time: the npm, corepack and yarn of
# the Node image bring their own dependencies, which the image scan reports.
ARG PACKAGES_FRESH
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
COPY --from=deps-worker /app /app
COPY tsconfig.base.json /app/
COPY packages/schema /app/packages/schema
COPY packages/core /app/packages/core
COPY apps/api /app/apps/api
COPY apps/worker /app/apps/worker
# The same attachment folder as the api image, with the same owner (the "node" user, uid 1000).
RUN mkdir -p /var/lib/balance/files \
 && chown node:node /var/lib/balance/files \
 && chmod 700 /var/lib/balance/files
USER node
WORKDIR /app/apps/worker
CMD ["node", "--import", "tsx", "src/main.ts"]

# ---- caddy: the modules of deploy/caddy/go.mod, checked by go.sum, built with GO_IMAGE's Go ----
FROM ${GO_IMAGE} AS caddy
ENV CGO_ENABLED=0
WORKDIR /src
COPY deploy/caddy/go.mod deploy/caddy/go.sum ./
RUN go mod download
COPY deploy/caddy/main.go ./
# -mod=readonly: the build fails if go.mod or go.sum would have to change.
RUN go build -mod=readonly -trimpath -o /go/bin/caddy .

# ---- web: Caddy with the built app, config/Caddyfile and the security headers ----
FROM ${CADDY_IMAGE} AS web
COPY --from=caddy /go/bin/caddy /usr/bin/caddy
ARG PACKAGES_FRESH
RUN apk upgrade --no-cache \
 && addgroup -S -g 10001 balance \
 && adduser -S -u 10001 -G balance -H -s /sbin/nologin balance \
 && mkdir -p /srv/web /data /config \
 && chown balance:balance /data /config
COPY --from=build-web /app/apps/web/dist /srv/web
COPY config/Caddyfile config/security-headers.caddy /etc/caddy/
# Numeric, so a host or orchestrator can tell it is not root without reading /etc/passwd.
USER 10001:10001
EXPOSE 8080 8443
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
