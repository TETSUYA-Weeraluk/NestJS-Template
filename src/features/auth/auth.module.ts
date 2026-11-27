import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { AppConfig } from '../../common/config/app-config';
import { AuthMailService } from './auth-mail.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginAttemptService } from './login-attempt.service';
import { PasswordTokenService } from './password-token.service';
import { RefreshTokenCleanupService } from './refresh-token-cleanup.service';
import { SessionService } from './session.service';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => {
        const auth = config.get('auth', { infer: true });
        return {
          secret: auth.jwtSecret,
          signOptions: {
            algorithm: 'HS256',
            expiresIn: auth.accessTokenTtlSeconds,
          },
          verifyOptions: { algorithms: ['HS256'] },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionService,
    JwtStrategy,
    LoginAttemptService,
    PasswordTokenService,
    AuthMailService,
    RefreshTokenCleanupService,
  ],
  // UsersModule ใช้ออกลิงก์ตั้งรหัสผ่าน และปิด session ตอนระงับ / ลบผู้ใช้
  exports: [PasswordTokenService, SessionService, AuthMailService],
})
export class AuthModule {}
