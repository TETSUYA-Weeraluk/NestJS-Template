import { Body, Controller, Get, HttpStatus, Ip, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { MessageResponseDto } from '../../common/dto/message.dto';
import { ThrottleTier } from '../../common/throttle/throttle-tier';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import { UserResponseDto } from '../users/dto/user.dto';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  CompletePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  LoginResponseDto,
  PasswordTokenDto,
  RefreshDto,
  TokenOwnerDto,
  TokenPairDto,
} from './dto/auth.dto';
import { PasswordTokenService } from './password-token.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwordTokens: PasswordTokenService,
  ) {}

  /** ใส่รหัสผิดซ้ำ: เตือนจำนวนครั้งที่เหลือ แล้วล็อก 15 นาที (429) */
  @Public()
  @Post('login')
  @ZodResponse({ status: HttpStatus.OK, type: LoginResponseDto })
  login(@Body() dto: LoginDto, @Ip() ip: string) {
    return this.auth.login(dto, ip);
  }

  /** ได้ token คู่ใหม่ refresh token เดิมใช้ไม่ได้อีก */
  @Public()
  @Post('refresh')
  @ZodResponse({ status: HttpStatus.OK, type: TokenPairDto })
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refresh_token);
  }

  /** ปิด session ปัจจุบัน (access token นี้ใช้ต่อไม่ได้ทันที) */
  @Post('logout')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  logout(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.logout(user);
  }

  @Get('me')
  @ZodResponse({ type: UserResponseDto })
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.me(user.id);
  }

  /** สำเร็จแล้วทุก session (รวมเครื่องนี้) ต้อง login ใหม่ */
  @Post('change-password')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(user.id, dto);
  }

  /** ตอบข้อความเดียวกันเสมอ ไม่บอกว่ามีบัญชีหรือไม่ · ขอซ้ำภายใน 60 วิ ไม่ส่งซ้ำ */
  @Public()
  @ThrottleTier('sensitive')
  @Post('forgot-password')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.passwordTokens.requestReset(dto.email);
  }

  /** ลิงก์ลืมรหัสผ่าน: เช็คว่ายังใช้ได้ก่อนแสดงฟอร์ม */
  @Public()
  @ThrottleTier('sensitive')
  @Post('reset-password/check')
  @ZodResponse({ status: HttpStatus.OK, type: TokenOwnerDto })
  checkResetPassword(@Body() dto: PasswordTokenDto) {
    return this.passwordTokens.check(dto.token, 'RESET_PASSWORD');
  }

  /** เปลี่ยนรหัสผ่านด้วยลิงก์ในอีเมล แล้วปิดทุก session */
  @Public()
  @ThrottleTier('sensitive')
  @Post('reset-password')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  resetPassword(@Body() dto: CompletePasswordDto, @Ip() ip: string) {
    return this.passwordTokens.complete(
      dto.token,
      'RESET_PASSWORD',
      dto.password,
      ip,
    );
  }

  /** ลิงก์ตั้งรหัสผ่าน (Admin สร้างบัญชีให้): เช็คว่ายังใช้ได้ก่อนแสดงฟอร์ม */
  @Public()
  @ThrottleTier('sensitive')
  @Post('set-password/check')
  @ZodResponse({ status: HttpStatus.OK, type: TokenOwnerDto })
  checkSetPassword(@Body() dto: PasswordTokenDto) {
    return this.passwordTokens.check(dto.token, 'SET_PASSWORD');
  }

  /** ตั้งรหัสผ่านครั้งแรก = ยืนยันอีเมล → บัญชี ACTIVE แล้ว login ได้ทันที */
  @Public()
  @ThrottleTier('sensitive')
  @Post('set-password')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  setPassword(@Body() dto: CompletePasswordDto, @Ip() ip: string) {
    return this.passwordTokens.complete(
      dto.token,
      'SET_PASSWORD',
      dto.password,
      ip,
    );
  }
}
