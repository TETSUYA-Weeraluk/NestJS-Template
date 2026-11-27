import { defineConfig } from 'prisma/config';

// Prisma CLI ไม่อ่าน .env เอง: โหลดถ้ามีไฟล์ (container / CI ส่ง env มาตรง ๆ ไม่มีไฟล์)
try {
  process.loadEnvFile();
} catch {
  // ไม่มี .env
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // prisma generate ไม่ต่อ DB: ไม่ตั้ง DATABASE_URL ก็ generate ได้ (migrate / studio ต้องตั้ง)
    url: process.env.DATABASE_URL ?? '',
    // ใช้กับ `migrate diff --from-migrations` (CI เช็คว่า migration ตรงกับ schema) · ไม่ตั้ง = Prisma จัดการเอง
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
