# syntax=docker/dockerfile:1
# NestJS API. Also used as-is by the one-shot `migrate` service.
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

# ─── deps + build ────────────────────────────────────────────
FROM base AS build
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* turbo.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile

# The generated client and its query engine must exist before tsc runs, and the
# engine must match the runtime image — schema.prisma pins
# binaryTargets = ["native", "linux-musl-openssl-3.0.x"] for node:22-alpine.
# Skipping this is the classic "works locally, PrismaClientInitializationError in
# prod" failure (§22).
RUN pnpm --filter @househelp/db exec prisma generate
RUN pnpm --filter @househelp/api... run build

# Prune the workspace down to what the API actually needs at runtime.
RUN pnpm deploy --filter @househelp/api --prod --legacy /app

# ─── runtime ─────────────────────────────────────────────────
FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=build /app ./
# pnpm deploy does not carry the generated client forward — copy it explicitly.
COPY --from=build /repo/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /repo/node_modules/@prisma/client ./node_modules/@prisma/client
# `prisma migrate deploy` runs from this image in the migrate service.
COPY --from=build /repo/packages/db/prisma ./packages/db/prisma

USER node
EXPOSE 3001
CMD ["node", "apps/api/dist/main"]
