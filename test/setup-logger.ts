import { Logger } from '@nestjs/common';

// log ของ Nest เขียน stdout ตรง (jest --silent ปิดไม่ได้): ปิดใน test · ดู log ด้วย TEST_LOGS=true pnpm test
if (process.env.TEST_LOGS !== 'true') {
  Logger.overrideLogger(false);
}
