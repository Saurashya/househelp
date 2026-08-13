# syntax=docker/dockerfile:1
# Next.js. No Prisma, no domain packages — apps/web renders and proxies (§2).
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* turbo.json tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @househelp/web... run build

FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /app

# Next standalone output carries only the traced dependencies.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public

USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
