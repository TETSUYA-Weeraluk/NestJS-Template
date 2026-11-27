import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import type { AppConfig } from './common/config/app-config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // เก็บ log ช่วง bootstrap ไว้จนกว่า configureApp ตั้ง logger ตาม LOG_FORMAT
    bufferLogs: true,
    // error ตอน start (เช่น ENV ผิด) ส่งต่อมาที่ catch ด้านล่าง แทน process.abort()
    abortOnError: false,
  });
  configureApp(app);
  // SIGTERM / SIGINT: ปิด HTTP server ก่อน แล้วค่อยปิด DB / Redis (onApplicationShutdown)
  app.enableShutdownHooks();

  const config = app.get<ConfigService<AppConfig, true>>(ConfigService);
  const { port, apiPrefix } = config.get('app', { infer: true });
  await app.listen(port);

  new Logger('Bootstrap').log(
    `Listening on port ${port} (API prefix /${apiPrefix})`,
  );
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
