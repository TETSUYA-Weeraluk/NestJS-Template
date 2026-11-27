import { ConsoleLogger, type LogLevel, RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { readFileSync } from 'fs';
import helmet from 'helmet';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { join } from 'path';
import { z } from 'zod';
import type { AppConfig } from './common/config/app-config';
import { compressionMiddleware } from './common/http/compression';
import { requestContext } from './common/http/request-context.middleware';
import { thaiDateReplacer } from './common/http/thai-time';

const PRODUCTION_LOG_LEVELS: LogLevel[] = ['fatal', 'error', 'warn', 'log'];
const DEV_LOG_LEVELS: LogLevel[] = [
  ...PRODUCTION_LOG_LEVELS,
  'debug',
  'verbose',
];

export const SWAGGER_PATH = 'docs';

/**
 * ตั้งค่า HTTP ของแอป (ใช้ร่วมกันระหว่าง main.ts และ e2e test ให้ทดสอบกับการตั้งค่าเดียวกับของจริง)
 */
export function configureApp(app: NestExpressApplication) {
  const config = app.get<ConfigService<AppConfig, true>>(ConfigService);
  const settings = config.get('app', { infer: true });

  app.useLogger(
    new ConsoleLogger({
      json: settings.logFormat === 'json',
      logLevels: settings.isProduction ? PRODUCTION_LOG_LEVELS : DEV_LOG_LEVELS,
    }),
  );

  // ข้อความ validation ค่าเริ่มต้นของ Zod (ที่ schema ไม่ได้เขียนข้อความเอง) เป็นภาษาไทย
  z.config(z.locales.th());

  app.setGlobalPrefix(settings.apiPrefix, {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ],
  });
  // Date ใน response ทุกเส้นเป็นเวลาไทย (+07:00)
  app.set('json replacer', thaiDateReplacer);
  // หลัง reverse proxy: ให้ req.ip เป็น IP จริงของ client (rate limit / ล็อก login ใช้ค่านี้)
  app.set('trust proxy', settings.trustProxy);

  app.enableCors({ origin: settings.corsOrigins, credentials: true });
  app.use(requestContext());
  app.use(helmet());
  app.use(compressionMiddleware());

  if (settings.swaggerEnabled) {
    setupSwagger(app, settings.name);
  }
}

/** Swagger UI ที่ /docs (JSON ที่ /docs-json) · production ปิดเป็นค่าเริ่มต้น (SWAGGER_ENABLED) */
export function setupSwagger(app: NestExpressApplication, title: string) {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle(title)
      .setVersion(packageVersion())
      .addBearerAuth()
      .addSecurityRequirements('bearer')
      .build(),
  );
  SwaggerModule.setup(SWAGGER_PATH, app, cleanupOpenApiDoc(document), {
    swaggerOptions: { persistAuthorization: true },
  });
  return document;
}

function packageVersion() {
  try {
    const pkg = JSON.parse(
      readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
    ) as { version?: string };
    return pkg.version ?? 'dev';
  } catch {
    return 'dev';
  }
}
