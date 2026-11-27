# AGENTS.md

Backend template: NestJS 11 + Prisma 7 (PostgreSQL) + Redis, with JWT auth (refresh-token rotation, login lockout), admin user management, an email outbox, audit log and Redis-locked cron jobs. New projects copy this repo, rename it (see README "เริ่มโปรเจกต์ใหม่"), then add features under `src/features/`.

## Commands

```bash
pnpm install
cp .env.example .env
docker compose up -d                 # db (Postgres 17) + redis + mailpit (SMTP :1025, UI :8025)
pnpm db:migrate                      # prisma migrate dev (create + apply a migration after editing schema.prisma)
pnpm db:generate                     # Prisma client → src/generated/prisma (git-ignored, never edit)
pnpm seed:admin                      # first ADMIN from SEED_ADMIN_* in .env
pnpm start:dev                       # http://localhost:3000/api/v1 · Swagger http://localhost:3000/docs
pnpm test                            # unit (*.spec.ts next to the source, no DB)
pnpm test:e2e                        # e2e (test/*.e2e-spec.ts, real Postgres DB named *_test)
pnpm check                           # lint + typecheck + unit + e2e
pnpm lint:fix && pnpm format
```

Node 24.22.3+ (`.nvmrc`), pnpm 11. Prisma 7 does not run `generate` after `migrate dev`: run `pnpm db:generate` yourself (`pnpm build` always does).

## Stack decisions

- NestJS 11 on Express 5, CommonJS output (`module: nodenext`). Not NestJS 12: it is ESM-only and `nestjs-zod` supports Nest ≤ 11. TypeScript 5.9 (`ts-jest` and `typescript-eslint` do not support 7).
- Validation and response serialization use **Zod 4 via `nestjs-zod`**, not class-validator. Request DTO: `class XDto extends createZodDto(Schema) {}`. Response DTO: `createZodDto(Schema, { codec: true })` + `@ZodResponse({ type: XDto })` on the handler, so the response is validated, stripped of undeclared fields and documented in Swagger from one schema. Dates in response schemas use `dateTimeSchema` (`src/common/dto/date-time.schema.ts`): Date → `+07:00` ISO string; plain `z.date()` breaks Swagger.
- Prisma 7 with `@prisma/adapter-pg`, generator `prisma-client` → import from `src/generated/prisma/client` and `.../enums`. `prisma.config.ts` is the default name, so the CLI needs no `--config`.
- Redis is required (ioredis, one connection in `RedisService`): rate limit storage (fails open), login lockout, forgot-password cooldown, cron locks, `ResultCache`.
- `PrismaService` / `RedisService` close in `onApplicationShutdown` (after the HTTP server stops), never in `onModuleDestroy`.

## Layout

- `src/common/` — cross-cutting, no business logic: `config/` (env schema + typed `AppConfig`), `core/core.module.ts` (global wiring), `prisma/`, `redis/`, `mail/` (SMTP + outbox + worker + HTML layout), `audit/`, `schedule/`, `throttle/`, `guards/`, `decorators/`, `filters/`, `interceptors/`, `pagination/`, `http/`, `dto/`, `types/`, `utils/`.
- `src/features/<feature>/` — one Nest module per feature: `<feature>.module.ts`, `.controller.ts`, `.service.ts`, `dto/<feature>.dto.ts`, `<feature>.select.ts` (Prisma select = response shape), specs next to the file. Register the module in `src/features/features.module.ts`.
- `src/health/` — `GET /health` (liveness, no dependencies) and `GET /health/ready` (DB + Redis, 503 when down). Both are outside the API prefix.
- `src/cli/` — scripts compiled with the app (run in containers as `node dist/cli/<name>.js`).
- `src/app.setup.ts` — HTTP setup shared by `main.ts` and e2e tests (prefix, CORS, helmet, compression, request id, Swagger, logger).
- `prisma/` — `schema.prisma`, `migrations/`. `test/` — e2e specs and helpers.

## Request pipeline (`src/common/core/core.module.ts`)

`JwtAuthGuard` → `RolesGuard` → `AppThrottlerGuard` → `ZodValidationPipe` → `SuccessResponseInterceptor` ⟶ `ZodSerializerInterceptor` → `GlobalExceptionFilter`.

- Every route needs a Bearer token. `@Public()` opts out, `@Auth('ADMIN')` restricts roles (class or handler), `@CurrentUser()` gives `AuthenticatedUser`.
- `JwtStrategy` loads the user and checks the session (refresh token with the token's `sid` not revoked / expired) on every request, so logout, suspend, delete and password changes take effect immediately, and the role comes from the DB.
- Success: `{ success: true, statusCode, data, meta?, timestamp, requestId }` (a service returning `{ data, meta }` gets `meta` lifted). Error: `{ success: false, statusCode, message: [...], timestamp, requestId }`; Zod errors are `[{ field, error }]`. Throw Nest `HttpException`s with Thai messages; Prisma P2025 → 404, P2002 → 409, anything else → 500 with a generic message (details only in the log).
- Rate limit: per route per caller (logged-in = per user, else per IP), `THROTTLE_LIMIT` / `THROTTLE_USER_LIMIT` per minute. `@ThrottleTier('sensitive')` (emails / token links, `THROTTLE_SENSITIVE_PER_HOUR` per hour) or `@ThrottleTier('heavy')` (20 / min, exports and reports). Over the limit = 429 with progressive blocks 1 → 3 → 5 → 10 → 30 → 60 min. Behind a proxy set `TRUST_PROXY`.

## Config

- Every ENV variable is declared once in `src/common/config/env.schema.ts` (type, default, production rules). `app-config.ts` groups it into `AppConfig`.
- Read config only through `ConfigService<AppConfig, true>`: `config.get('auth', { infer: true })`. Never read `process.env` in app code (`skipProcessEnv: true`); CLI scripts are the exception.
- Adding a variable: add it to `envSchema`, map it in `toAppConfig`, document it in `.env.example`, add a case to `app-config.spec.ts` if it has rules.
- Under `NODE_ENV=test` the `.env` file is ignored; e2e ENV comes from `test/setup-env.ts`.

## Accounts

- `User.email` is the login (lower-cased by `emailSchema`). `email_key` (unique, nullable) holds it while the row owns the email; soft delete sets it to null so the email can be used for a new row. Look users up by `email_key`. Always filter `deleted_at: null`.
- Admins create users (`POST /users`, status `PENDING_VERIFICATION`, no password); a `SET_PASSWORD` link is emailed. `POST /auth/set-password` activates. Forgot password: `POST /auth/forgot-password` (same answer for every email, 60 s cooldown) → `POST /auth/reset-password` (revokes all sessions). Links are single-use sha256-hashed `PasswordToken` rows; the frontend POSTs the token (no GET links into the API).
- Login lockout (`LoginAttemptService`, 15 min): 5 wrong passwords per IP + account, 10 per account, `LOGIN_LOCK_IP_MAX` per IP. From the 3rd failure the message says how many tries are left; the locking failure emails the owner once per window.
- Refresh tokens rotate on every refresh; reusing a rotated token more than 10 s later revokes the whole session.
- Admins cannot suspend, delete or change the role of themselves, and the last active ADMIN cannot be removed (advisory lock in the same transaction).

## Adding a feature

1. Model in `prisma/schema.prisma` (snake_case fields, `@@map("plural_table")`, `id String @id @default(uuid(7)) @db.Uuid`, `deleted_at` if soft-deleted) → `pnpm db:migrate --name <change>`.
2. `src/features/<name>/`: DTOs with Zod (`dto/<name>.dto.ts`), a `select` constant matching the response schema, service, controller with `@ZodResponse`, module. Add to `FeaturesModule`.
3. Lists use `paginationQuerySchema([...sortable])` + `toSkipTake` / `buildMeta` and return `{ data, meta }`.
4. Admin-managed writes call `AuditLogService.record(tx, …)` inside the same `$transaction` (add the entity to `AUDIT_ENTITY`).
5. Emails: build with `composeMail` (`src/common/mail/mail-layout.ts`, escape user values with `escapeHtml`), `MailService.enqueue(tx, …)` in the transaction, `MailWorkerService.kick()` after commit.
6. Cron: `registerScheduledJob` in `onApplicationBootstrap`, `stop()` in `onModuleDestroy`, skip when `jobs.enabled` is false (see `RefreshTokenCleanupService`).
7. Unit tests for rules, e2e tests for the HTTP contract.

## Conventions

- Code comments and user-facing messages are in **Thai**; identifiers, logs and commit messages in English. Comments explain _why_, briefly.
- Relative imports only (no path aliases). `import type` for type-only imports.
- Database: model / enum PascalCase, columns snake_case, tables snake_case plural. Raw SQL compares timestamps with `now() AT TIME ZONE 'UTC'` (Prisma stores UTC in `timestamp` columns).
- Do not return Prisma rows with secrets: select only response fields (`userSelect`), and let `@ZodResponse` strip the rest.
- Tests: mock Prisma / external services in unit tests (`FakeRedis` in `src/common/redis/testing/`, `testConfig()` in `src/common/config/testing/`). E2E uses the real app (`test/test-app.ts`) against Postgres and `FakeRedis`; the e2e DB name must end with `_test`.
- Commit messages: one imperative sentence ending with a period (e.g. `Add the orders module.`).
- Never commit `.env*` files other than the `*.example` ones.
- CI (`.github/workflows/ci.yml`) runs lint, typecheck, format check, unit, e2e, build, and fails when `schema.prisma` has changes without a migration.
