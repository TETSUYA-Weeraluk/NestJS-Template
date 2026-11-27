import { execFileSync } from 'child_process';
import { join } from 'path';
import { testDatabaseUrl } from './test-database';

/**
 * ก่อนรัน e2e ทั้งชุด: apply migration ที่ยังไม่ได้ apply กับ DB ทดสอบ (prisma migrate deploy ไม่ลบข้อมูล)
 * แต่ละไฟล์ test ล้างแถวของตัวเองด้วย resetDatabase() (TRUNCATE) ใน beforeEach
 */
export default function globalSetup() {
  const root = join(__dirname, '..');
  execFileSync(
    join(root, 'node_modules', '.bin', 'prisma'),
    ['migrate', 'deploy'],
    {
      cwd: root,
      env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
      stdio: 'pipe',
    },
  );
}
