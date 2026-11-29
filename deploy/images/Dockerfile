# One image for every Tail process. The command picks which: web, worker, or migrate.
#
#   docker build -f deploy/images/Dockerfile -t tail .

FROM oven/bun:1.4.4 AS install
WORKDIR /src
COPY package.json bun.lock bunfig.toml ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/domain/package.json packages/domain/
COPY packages/server/package.json packages/server/

FROM install AS build
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile
COPY . .
RUN scripts/check-code.sh
RUN bun run build
# Bundle each process with its dependencies inlined, so the runtime stage needs no
# node_modules. Outputs mirror the source layout: migrate finds ../../drizzle next to
# itself, and the web server serves build/client next to its index.js.
RUN bun build apps/web/build/index.js --target=bun --splitting --outdir /out/apps/web/build \
    && cp -R apps/web/build/client /out/apps/web/build/client \
    && bun build apps/worker/src/main.ts --target=bun --outdir /out/apps/worker \
    && bun build packages/server/src/db/migrate.ts --target=bun --outdir /out/packages/server/src/db \
    && cp -R packages/server/drizzle /out/packages/server/drizzle

FROM oven/bun:1.4.4-alpine
LABEL org.opencontainers.image.title="Tail" \
      org.opencontainers.image.description="Self-hosted issue tracker with two-way GitHub and GitLab sync" \
      org.opencontainers.image.source="https://github.com/Harville-Labs/Tail" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
RUN addgroup -S -g 10001 tail \
    && adduser -S -D -H -u 10001 -G tail -s /sbin/nologin tail \
    && mkdir -p /data/attachments \
    && chown 10001:10001 /data/attachments
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out ./
COPY deploy/images/entrypoint.sh /usr/local/bin/tail-entrypoint
USER 10001:10001
EXPOSE 3000 8080
ENTRYPOINT ["tail-entrypoint"]
CMD ["web"]
