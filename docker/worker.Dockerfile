# syntax=docker/dockerfile:1
# NestJS standalone application context — pg-boss consumers, no HTTP listener.
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* turbo.json tsconfig.base.json ./
COPY packages ./packages
# The worker is a second Nest context over the API's providers (§2), so it builds
# from apps/api too — not just its own source.
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @househelp/db exec prisma generate
RUN pnpm --filter @househelp/worker... run build
RUN pnpm deploy --filter @househelp/worker --prod --legacy /app

FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=build /app ./
COPY --from=build /repo/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /repo/node_modules/@prisma/client ./node_modules/@prisma/client

USER node
# SIGTERM drains in-flight handlers for 30s (QueueService.onApplicationShutdown).
STOPSIGNAL SIGTERM
CMD ["node", "apps/worker/dist/main"]
