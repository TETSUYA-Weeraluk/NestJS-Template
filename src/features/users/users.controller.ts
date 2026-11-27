import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { MessageResponseDto } from '../../common/dto/message.dto';
import { UuidParamPipe } from '../../common/http/uuid-param.pipe';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import {
  CreateUserDto,
  PaginatedUsersDto,
  UpdateUserDto,
  UserResponseDto,
  UsersQueryDto,
} from './dto/user.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@Auth('ADMIN')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ZodResponse({ type: PaginatedUsersDto })
  findAll(@Query() query: UsersQueryDto) {
    return this.users.findAll(query);
  }

  @Get(':id')
  @ZodResponse({ type: UserResponseDto })
  findOne(@Param('id', UuidParamPipe) id: string) {
    return this.users.findOne(id);
  }

  /** ไม่รับรหัสผ่าน: ส่งลิงก์ตั้งรหัสผ่านไปที่อีเมล ระหว่างนั้นสถานะ PENDING_VERIFICATION */
  @Post()
  @ZodResponse({ status: HttpStatus.CREATED, type: UserResponseDto })
  create(@Body() dto: CreateUserDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.users.create(dto, actor);
  }

  @Patch(':id')
  @ZodResponse({ type: UserResponseDto })
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.users.update(id, dto, actor);
  }

  /** ส่งลิงก์ตั้งรหัสผ่านใหม่ (ผู้ใช้ที่ยังไม่ได้ตั้งรหัสผ่าน) ลิงก์เดิมใช้ไม่ได้อีก */
  @Post(':id/resend-invite')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  resendInvite(@Param('id', UuidParamPipe) id: string) {
    return this.users.resendInvite(id);
  }

  @Post(':id/suspend')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  suspend(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.users.suspend(id, actor);
  }

  @Post(':id/activate')
  @ZodResponse({ status: HttpStatus.OK, type: MessageResponseDto })
  activate(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.users.activate(id, actor);
  }

  /** soft delete */
  @Delete(':id')
  @ZodResponse({ type: MessageResponseDto })
  remove(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.users.remove(id, actor);
  }
}
