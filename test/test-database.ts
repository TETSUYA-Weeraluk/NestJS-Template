/**
 * DB ของ e2e: TEST_DATABASE_URL (ไม่ตั้ง = DB `app_test` บน Postgres ของ docker compose)
 * ชื่อ database ต้องลงท้าย `_test` เสมอ: global-setup ล้างทั้ง DB ก่อนรัน กันล้าง DB dev โดยไม่ตั้งใจ
 */
export function testDatabaseUrl() {
  const url =
    process.env.TEST_DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5432/app_test';
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) {
    throw new Error(
      `TEST_DATABASE_URL must point to a database whose name ends with "_test" (got "${name}")`,
    );
  }
  return url;
}
