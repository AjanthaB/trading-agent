# Optional Docker build for moving off Vercel to GCP Cloud Run / VPS
FROM oven/bun:1.3-alpine AS base
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/brokers/package.json packages/brokers/package.json
COPY packages/ai/package.json packages/ai/package.json

RUN bun install --frozen-lockfile || bun install

COPY . .
RUN bun run --cwd apps/web build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["bun", "run", "--cwd", "apps/web", "start"]
