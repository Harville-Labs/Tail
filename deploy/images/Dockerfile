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

FROM install AS production-deps
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --production

FROM oven/bun:1.4.4-slim
LABEL org.opencontainers.image.title="Tail" \
      org.opencontainers.image.description="Self-hosted issue tracker with two-way GitHub and GitLab sync" \
      org.opencontainers.image.source="https://github.com/Harville-Labs/Tail" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
RUN groupadd --gid 10001 tail \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin tail
WORKDIR /app
ENV NODE_ENV=production
COPY --from=production-deps /src/node_modules node_modules
COPY package.json bunfig.toml ./
COPY packages/domain packages/domain
COPY packages/server/package.json packages/server/
COPY packages/server/src packages/server/src
COPY packages/server/drizzle packages/server/drizzle
COPY apps/worker/package.json apps/worker/
COPY apps/worker/src apps/worker/src
COPY apps/web/package.json apps/web/
COPY --from=build /src/apps/web/build apps/web/build
COPY deploy/images/entrypoint.sh /usr/local/bin/tail-entrypoint
USER 10001:10001
EXPOSE 3000 8080
ENTRYPOINT ["tail-entrypoint"]
CMD ["web"]
