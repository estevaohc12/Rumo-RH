# ============================================================================
# RUMO RH — DOCKERFILE BACKEND API (MULTI-STAGE, NÃO-ROOT)
# ============================================================================
FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@latest --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/

RUN pnpm install --frozen-lockfile --filter @rumo-rh/api...

COPY packages/shared/src ./packages/shared/src
COPY apps/api/src ./apps/api/src

RUN pnpm --filter @rumo-rh/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV API_HOST=0.0.0.0
ENV STORAGE_LOCAL_PATH=/app/uploads-locais

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/shared ./packages/shared

RUN mkdir -p /app/uploads-locais && chown -R node:node /app/uploads-locais
USER node

EXPOSE 3333
CMD ["node", "apps/api/dist/server.js"]
