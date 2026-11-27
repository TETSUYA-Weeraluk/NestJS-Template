import { PrismaPg } from '@prisma/adapter-pg';
import { hashPassword } from '../features/auth/password';
import { PrismaClient } from '../generated/prisma/client';

/**
 * สร้าง / ตั้งรหัสผ่าน ADMIN 1 คนโดยไม่แตะข้อมูลอื่น (ใช้กับทุก environment)
 * อยู่ใน src จึงถูก build ไปกับแอป: รันใน container ได้ (ไม่ต้องมี tsx / pnpm)
 *
 *   dev:        pnpm seed:admin                     (อ่าน SEED_ADMIN_* จาก .env)
 *   container:  node dist/cli/seed-admin.js         (ส่ง SEED_ADMIN_* ผ่าน -e)
 *   ทุก deploy: node dist/cli/seed-admin.js --if-missing  (Dockerfile stage migrate รันต่อจาก migrate deploy)
 *
 * --if-missing: ไม่ได้ตั้ง SEED_ADMIN_* = ข้าม · มีอีเมลนี้อยู่แล้ว = ข้าม (ไม่ทับรหัสที่เปลี่ยนภายหลัง)
 * ไม่ใส่ --if-missing: มีอยู่แล้ว = ตั้งรหัสผ่านใหม่ และให้เป็น ADMIN / ACTIVE
 */

const IF_MISSING = process.argv.includes('--if-missing');
const MIN_PASSWORD_LENGTH = 12;

function loadEnvFile() {
  try {
    process.loadEnvFile();
  } catch {
    // ไม่มี .env (container ส่ง env มาตรง ๆ)
  }
}

function readAdmin() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const errors: string[] = [];
  if (!email) errors.push('SEED_ADMIN_EMAIL is required');
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    errors.push(
      `SEED_ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`,
    );
  }
  if (errors.length > 0 || !email || !password)
    throw new Error(errors.join('\n'));
  return { email, password };
}

async function main() {
  loadEnvFile();
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');

  if (
    IF_MISSING &&
    !process.env.SEED_ADMIN_EMAIL &&
    !process.env.SEED_ADMIN_PASSWORD
  ) {
    console.log('Seed admin skipped: SEED_ADMIN_EMAIL is not set');
    return;
  }
  const admin = readAdmin();

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const existing = await prisma.user.findUnique({
      where: { email_key: admin.email },
      select: { id: true },
    });
    if (existing && IF_MISSING) {
      console.log(`Seed admin skipped: ${admin.email} already exists`);
      return;
    }

    const password_hash = await hashPassword(admin.password);
    const user = await prisma.user.upsert({
      where: { email_key: admin.email },
      create: {
        email: admin.email,
        email_key: admin.email,
        first_name: 'Admin',
        last_name: 'System',
        password_hash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
      update: { password_hash, role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true, email: true },
    });
    // รหัสผ่านเปลี่ยน: ปิด session เดิมทุกเครื่อง
    await prisma.refreshToken.updateMany({
      where: { user_id: user.id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    console.log(
      `${existing ? 'Updated' : 'Created'} admin: ${user.email} (${user.id})`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(
    'Seed admin failed:',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
