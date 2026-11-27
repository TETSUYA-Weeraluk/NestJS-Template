# NestJS Template

Template สำหรับขึ้นโปรเจกต์ backend ใหม่: **NestJS 11 + Prisma 7 (PostgreSQL) + Redis + Zod**
มีระบบที่ทุกโปรเจกต์ต้องใช้พร้อมใช้งานและมี test ครอบแล้ว

- Login ด้วย JWT + refresh token (rotate ทุกครั้ง, จับ token ที่ถูกขโมยไปใช้ซ้ำ), logout มีผลทันที
- ล็อกการใส่รหัสผิด (ต่อ IP + บัญชี / ต่อบัญชี / ต่อ IP) และแจ้งเจ้าของบัญชีทางอีเมล
- Admin จัดการผู้ใช้ (สร้าง → ส่งลิงก์ตั้งรหัสผ่านทางอีเมล, ระงับ, ลบแบบ soft delete) กันลบ ADMIN คนสุดท้าย
- ลืมรหัสผ่าน / ตั้งรหัสผ่านผ่านลิงก์ในอีเมล (ใช้ได้ครั้งเดียว)
- คิวอีเมล (outbox + retry) · audit log · cron ที่รันเครื่องเดียวเมื่อมีหลาย instance
- rate limit ใน Redis (ต่อผู้ใช้ / ต่อ IP, บล็อกเพิ่มขั้น) · response / error รูปแบบเดียวกันทุกเส้น · Swagger
- Docker (multi-stage), docker compose, GitHub Actions CI

รายละเอียดสถาปัตยกรรมและข้อตกลงในการเขียนโค้ด: [AGENTS.md](AGENTS.md)

## เริ่มโปรเจกต์ใหม่จาก template

1. สร้าง repo ใหม่จาก template นี้ (GitHub: **Use this template**) หรือ copy โฟลเดอร์แล้ว `git init`
2. เปลี่ยนชื่อ:
   - `package.json` → `name`, `description`
   - `.env.example` / `.env.production.example` → `APP_NAME` (ชื่อระบบในอีเมล / Swagger), `COMPOSE_PROJECT_NAME`
   - สีอีเมล: `COLORS` ใน `src/common/mail/mail-layout.ts`
3. บรรทัดแรกของ `AGENTS.md` เขียนว่าระบบนี้ทำอะไร
4. ไม่ใช้ส่วนไหนก็ลบออกได้ (เช่นไม่ต้องการอีเมล: ลบ `PasswordToken` / forgot-password ใน `features/auth` แล้วให้ admin ตั้งรหัสผ่านให้)
5. เพิ่ม feature แรกตามขั้นตอนใน AGENTS.md หัวข้อ "Adding a feature"

## เริ่มต้น (development)

ต้องมี Node 24.22.3+ (`nvm use`), pnpm 11 (`corepack enable`) และ Docker

```bash
pnpm install
cp .env.example .env           # แล้วตั้ง SEED_ADMIN_PASSWORD (อย่างน้อย 12 ตัว)
docker compose up -d           # Postgres + Redis + Mailpit
pnpm db:migrate                # สร้างตารางตาม migration
pnpm db:generate               # สร้าง Prisma client
pnpm seed:admin                # สร้าง ADMIN คนแรก
pnpm start:dev
```

- API: http://localhost:3000/api/v1 · Swagger: http://localhost:3000/docs
- อีเมลที่ระบบส่ง (ลิงก์ตั้งรหัสผ่าน ฯลฯ): http://localhost:8025 (Mailpit)

## คำสั่งที่ใช้บ่อย

| คำสั่ง                            | ทำอะไร                                                   |
| ------------------------------- | -------------------------------------------------------- |
| `pnpm start:dev`                | รันแบบ watch                                              |
| `pnpm db:migrate --name <ชื่อ>`   | แก้ `prisma/schema.prisma` แล้วสร้าง migration ใหม่          |
| `pnpm db:generate`              | สร้าง Prisma client ใหม่ (หลังแก้ schema / ดึงโค้ดใหม่)         |
| `pnpm db:studio`                | เปิด Prisma Studio ดูข้อมูล                                  |
| `pnpm test`                     | unit test (ไม่ต้องมี DB)                                    |
| `pnpm test:e2e`                 | e2e test กับ Postgres จริง (DB ชื่อ `app_test` สร้างให้อัตโนมัติ) |
| `pnpm check`                    | lint + typecheck + unit + e2e (รันก่อนเปิด PR)              |
| `pnpm lint:fix` / `pnpm format` | แก้ lint / จัดรูปแบบโค้ด                                     |
| `pnpm build`                    | generate Prisma client + build ไป `dist/`                |
| `pnpm seed:admin`               | สร้าง / ตั้งรหัสผ่าน ADMIN จาก `SEED_ADMIN_*`                 |

## โครงสร้างโปรเจกต์

```
src/
├── main.ts / app.setup.ts     # bootstrap + ตั้งค่า HTTP (ใช้ร่วมกับ e2e)
├── app.module.ts
├── common/                    # โครงสร้างพื้นฐาน ไม่มี business logic
│   ├── config/                # env.schema.ts (ENV ทุกตัว) → app-config.ts (AppConfig)
│   ├── core/core.module.ts    # guard / pipe / interceptor / filter ระดับ global
│   ├── prisma/  redis/  mail/  audit/  schedule/  throttle/
│   ├── guards/  decorators/  filters/  interceptors/  pagination/  http/  dto/  types/
├── features/                  # 1 โฟลเดอร์ = 1 Nest module
│   ├── auth/                  # login, refresh, logout, me, เปลี่ยน / ลืม / ตั้งรหัสผ่าน
│   └── users/                 # Admin จัดการผู้ใช้
├── health/                    # GET /health, GET /health/ready
├── cli/                       # script ที่ build ไปกับแอป (seed-admin)
└── generated/prisma/          # Prisma client (git-ignored)
prisma/                        # schema.prisma + migrations
test/                          # e2e test + helper
```

## API ที่มีให้

| Method               | Path                                                  | สิทธิ์    |                                                       |
| -------------------- | ----------------------------------------------------- | ------ | ----------------------------------------------------- |
| POST                 | `/auth/login`                                         | public | ได้ access + refresh token                             |
| POST                 | `/auth/refresh`                                       | public | ได้ token คู่ใหม่ (ตัวเดิมใช้ไม่ได้อีก)                         |
| POST                 | `/auth/logout`                                        | login  | ปิด session ปัจจุบัน                                      |
| GET                  | `/auth/me`                                            | login  | ข้อมูลผู้ใช้ที่ login อยู่                                     |
| POST                 | `/auth/change-password`                               | login  | เปลี่ยนรหัสผ่าน (ปิดทุก session)                            |
| POST                 | `/auth/forgot-password`                               | public | ส่งลิงก์เปลี่ยนรหัสผ่าน                                      |
| POST                 | `/auth/reset-password/check` · `/auth/reset-password` | public | ตรวจลิงก์ / ตั้งรหัสใหม่                                    |
| POST                 | `/auth/set-password/check` · `/auth/set-password`     | public | ตรวจลิงก์ / ตั้งรหัสครั้งแรก                                 |
| GET · POST           | `/users`                                              | ADMIN  | รายการ (แบ่งหน้า ค้นหา กรอง เรียง) / สร้าง + ส่งลิงก์ตั้งรหัสผ่าน |
| GET · PATCH · DELETE | `/users/:id`                                          | ADMIN  | ดู / แก้ชื่อ-role / soft delete                           |
| POST                 | `/users/:id/suspend` · `/activate` · `/resend-invite` | ADMIN  | ระงับ / เปิดใช้ / ส่งลิงก์ใหม่                               |

ทุก path อยู่ใต้ `API_PREFIX` (ค่าเริ่มต้น `/api/v1`) ยกเว้น `/health`

รูปแบบ response:

```jsonc
// สำเร็จ (list มี meta)
{ "success": true, "statusCode": 200, "data": [...], "meta": { "page": 1, "limit": 20, "count": 42, "totalPages": 3 },
  "timestamp": "2026-11-27T10:00:00.000+07:00", "requestId": "..." }
// ผิดพลาด (validation = [{ field, error }])
{ "success": false, "statusCode": 400, "message": [{ "field": "email", "error": "รูปแบบอีเมลไม่ถูกต้อง" }],
  "timestamp": "...", "requestId": "..." }
```

วันเวลาใน response เป็นเวลาไทย (`+07:00`) ทุกเส้น · ส่ง header `X-Request-Id` มาได้ (ไม่ส่ง = สร้างให้) ใช้ตามหา log

## Environment

ENV ทั้งหมดประกาศไว้ที่เดียว `src/common/config/env.schema.ts` (ชนิด ค่าเริ่มต้น และกฎของ production) ตั้งผิด = แอป start ไม่ขึ้นพร้อมบอกทุกตัวที่ผิด
ตัวอย่างค่า: `.env.example` (dev) และ `.env.production.example`

production บังคับ: `JWT_SECRET` สุ่มอย่างน้อย 32 ตัว, `CORS_ORIGIN`, และถ้าตั้ง `MAIL_HOST` ต้องมี `MAIL_FROM` + `FRONTEND_URL` · หลัง reverse proxy ตั้ง `TRUST_PROXY`

## Deploy ด้วย Docker

```bash
# ทั้ง stack บนเครื่องเดียว (dev)
docker compose --profile app up -d --build

# production: สร้าง .env.production จาก .env.production.example ก่อน
docker compose --env-file .env.production --profile app up -d --build
```

- service `migrate` รัน `prisma migrate deploy` แล้วสร้าง ADMIN จาก `SEED_ADMIN_*` ถ้ายังไม่มี ก่อน `api` จะ start
- image ของ `api` มีแค่ production dependency และรันเป็น user `node`
- health check: `/health` (process ยังทำงาน) สำหรับ container, `/health/ready` (DB + Redis พร้อม) สำหรับ load balancer
- รันหลาย instance ได้: rate limit / ล็อก login อยู่ใน Redis, cron ใช้ lock ใน Redis, คิวอีเมลใช้ `SKIP LOCKED`
- ปิดงานเบื้องหลังใน instance ที่ไม่ต้องการ: `JOBS_ENABLED=false`, `MAIL_WORKER_ENABLED=false`

## Test

- `pnpm test` — unit test ข้างไฟล์ต้นฉบับ (`*.spec.ts`) mock DB / Redis ไม่ต้องมีอะไรรันอยู่
- `pnpm test:e2e` — แอปจริงทั้งก้อนกับ Postgres จริง (Redis ใช้ตัวปลอมในหน่วยความจำ) ใช้ `TEST_DATABASE_URL` (ไม่ตั้ง = `app_test` บน Postgres ของ docker compose) ชื่อ DB ต้องลงท้าย `_test` เพราะ test ล้างข้อมูลทุกตาราง
- CI รันทั้งหมด + build + เช็คว่า `schema.prisma` ตรงกับ migration
