FROM node:24.22.1-bookworm-slim AS build
WORKDIR /site-src
ENV ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false KNABA_RELEASE_MODE=official
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . ./
RUN npm run build && npm run verify:build
FROM node:24.22.1-bookworm-slim
WORKDIR /app
ARG GIT_SHA
LABEL org.opencontainers.image.revision=$GIT_SHA
ENV NODE_ENV=production PORT=8080
COPY --from=build --chown=node:node /site-src/vps ./vps
COPY --from=build --chown=node:node /site-src/dist ./dist
COPY --from=build --chown=node:node /site-src/drizzle ./drizzle
COPY --from=build --chown=node:node /site-src/package.json ./
RUN mkdir -p /var/lib/knaba && chown node:node /var/lib/knaba
USER node
EXPOSE 8080
CMD ["node","/app/vps/server.mjs"]
