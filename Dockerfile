# syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:24.22.3-bookworm-slim

# Stage 1: deps + Prisma client + build
FROM ${NODE_IMAGE} AS builder

# Prisma CLI (migrate) หาเวอร์ชัน OpenSSL จากโปรแกรม openssl: image slim ไม่มี
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@11.10.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
# build = prisma generate + nest build (generate ไม่ต่อ DB)
RUN pnpm run build

# Stage 2: migration job (มี Prisma CLI) — `docker build --target migrate`
# migrate deploy แล้วสร้าง ADMIN ถ้ายังไม่มี (ไม่ตั้ง SEED_ADMIN_* = ข้าม · มีอยู่แล้ว = ไม่แตะรหัสผ่าน)
FROM builder AS migrate
CMD ["sh", "-c", "pnpm exec prisma migrate deploy && node dist/cli/seed-admin.js --if-missing"]

# Stage 3: production deps only
FROM builder AS prod-deps
RUN pnpm prune --prod --ignore-scripts

# Stage 4: runtime (default target)
FROM ${NODE_IMAGE} AS runner

ENV NODE_ENV=production
WORKDIR /app

COPY --from=prod-deps --chown=node:node /app/package.json ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist

USER node
EXPOSE 3000

# liveness: process ยังตอบได้ (readiness ที่ /health/ready ใช้กับ load balancer)
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main"]
