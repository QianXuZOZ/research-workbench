FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json* ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
ARG TARGETARCH
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build && \
    rm -rf /app/.next/standalone/node_modules/@img \
           /app/.next/standalone/node_modules/sharp \
           /app/.next/standalone/data \
           /app/.next/standalone/drizzle && \
    if [ -d /app/.next/standalone/node_modules/better-sqlite3/prebuilds ]; then \
      arch="${TARGETARCH:-}"; \
      if [ -z "$arch" ]; then \
        case "$(uname -m)" in \
          x86_64|amd64) arch="amd64" ;; \
          aarch64|arm64) arch="arm64" ;; \
        esac; \
      fi; \
      keep=""; \
      case "$arch" in \
        amd64) keep="linux-x64.node" ;; \
        arm64) keep="linux-arm64.node" ;; \
      esac; \
      if [ -n "$keep" ] && [ -f "/app/.next/standalone/node_modules/better-sqlite3/prebuilds/$keep" ]; then \
        find /app/.next/standalone/node_modules/better-sqlite3/prebuilds -maxdepth 1 -type f ! -name "$keep" -delete; \
      fi; \
    fi && \
    mkdir -p /app/.next/standalone-deps /app/.next/standalone-media && \
    mv /app/.next/standalone/node_modules /app/.next/standalone-deps/node_modules && \
    if [ -d /app/.next/static/media ]; then \
      mv /app/.next/static/media /app/.next/standalone-media/media; \
    else \
      mkdir -p /app/.next/standalone-media/media; \
    fi && \
    find /app/.next/standalone-deps/node_modules /app/.next/standalone-media/media -exec touch -h -d '@0' {} +

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs && mkdir -p /data/uploads /data/exports && chown -R nextjs:nodejs /data /app
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone-deps/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone-media/media ./.next/static/media
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
