import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AUDIT_ENTITY,
  AuditLogService,
} from '../../common/audit/audit-log.service';
import {
  buildMeta,
  toSkipTake,
} from '../../common/pagination/pagination.utils';
import type { Paginated } from '../../common/pagination/pagination.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import type { Prisma } from '../../generated/prisma/client';
import {
  AuditAction,
  UserRole,
  UserStatus,
} from '../../generated/prisma/enums';
import { AuthMailService } from '../auth/auth-mail.service';
import { PasswordTokenService } from '../auth/password-token.service';
import { SessionService } from '../auth/session.service';
import type {
  CreateUserDto,
  UpdateUserInput,
  UserResponse,
  UsersQuery,
} from './dto/user.dto';
import { userSelect } from './users.select';

/** คนที่เรียก API: id ใช้บันทึก audit log และกันจัดการบัญชีตัวเอง */
type Actor = Pick<AuthenticatedUser, 'id'>;

/**
 * lock ตอนลด role / ระงับ / ลบ ADMIN: กัน ADMIN 2 คนทำกับกันเองพร้อมกัน
 * แล้วต่างคนต่างเห็นว่ายังเหลืออีกคน (สุดท้ายไม่เหลือ ADMIN เลย)
 */
const LAST_ADMIN_LOCK = 'users:last-admin-guard';

const activeUser = { deleted_at: null } satisfies Prisma.UserWhereInput;

/**
 * จัดการผู้ใช้ (ADMIN): ทุก action ที่เปลี่ยนข้อมูลบันทึก audit log ใน transaction เดียวกัน
 * กันล็อกตัวเองออกจากระบบ: ลบ / ระงับ / เปลี่ยน role ของตัวเองไม่ได้ และต้องเหลือ ADMIN ที่ใช้งานได้อย่างน้อย 1 คน
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly passwordTokens: PasswordTokenService,
    private readonly sessions: SessionService,
    private readonly authMail: AuthMailService,
  ) {}

  async findAll(query: UsersQuery): Promise<Paginated<UserResponse>> {
    const where: Prisma.UserWhereInput = {
      ...activeUser,
      ...(query.role && { role: query.role }),
      ...(query.status && { status: query.status }),
      ...(query.search && {
        OR: [
          { email: { contains: query.search, mode: 'insensitive' } },
          { first_name: { contains: query.search, mode: 'insensitive' } },
          { last_name: { contains: query.search, mode: 'insensitive' } },
        ],
      }),
    };

    // nulls ใช้ได้เฉพาะ column ที่เป็น null ได้: ผู้ใช้ที่ไม่เคย login อยู่ท้ายเสมอ
    const sortBy = (
      query.sort === 'last_login_at'
        ? { last_login_at: { sort: query.order, nulls: 'last' } }
        : { [query.sort]: query.order }
    ) as Prisma.UserOrderByWithRelationInput;

    const [data, count] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: userSelect,
        // id ต่อท้าย: ค่าที่เรียงซ้ำกันได้ลำดับคงที่ทุกหน้า
        orderBy: [sortBy, { id: 'asc' }],
        ...toSkipTake(query),
      }),
      this.prisma.user.count({ where }),
    ]);

    return { data, meta: buildMeta(count, query) };
  }

  async findOne(id: string): Promise<UserResponse> {
    const user = await this.prisma.user.findFirst({
      where: { ...activeUser, id },
      select: userSelect,
    });
    if (!user) throw new NotFoundException('ไม่พบผู้ใช้');
    return user;
  }

  /** สร้างบัญชี PENDING_VERIFICATION แล้วส่งลิงก์ตั้งรหัสผ่านทางอีเมล (ใส่คิวใน transaction เดียวกัน) */
  async create(dto: CreateUserDto, actor: Actor): Promise<UserResponse> {
    await this.assertEmailAvailable(dto.email);

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: dto.email,
          email_key: dto.email,
          first_name: dto.first_name,
          last_name: dto.last_name,
          role: dto.role,
          status: UserStatus.PENDING_VERIFICATION,
        },
        select: userSelect,
      });
      await this.passwordTokens.issue(tx, created, 'SET_PASSWORD');
      await this.record(tx, actor, AuditAction.CREATE, created.id, {
        after: created,
      });
      return created;
    });
    this.authMail.kick();
    return user;
  }

  /** ส่งลิงก์ตั้งรหัสผ่านใหม่ (ลิงก์เดิมใช้ไม่ได้อีก) เฉพาะผู้ใช้ที่ยังไม่ได้ตั้งรหัสผ่าน */
  async resendInvite(id: string) {
    const user = await this.findOne(id);
    if (user.status !== UserStatus.PENDING_VERIFICATION) {
      throw new BadRequestException('ผู้ใช้นี้ตั้งรหัสผ่านแล้ว');
    }
    await this.prisma.$transaction((tx) =>
      this.passwordTokens.issue(tx, user, 'SET_PASSWORD'),
    );
    this.authMail.kick();
    return { message: 'ส่งลิงก์ตั้งรหัสผ่านใหม่แล้ว' };
  }

  async update(
    id: string,
    dto: UpdateUserInput,
    actor: Actor,
  ): Promise<UserResponse> {
    const before = await this.findOne(id);
    const demotesAdmin =
      dto.role !== undefined &&
      dto.role !== before.role &&
      before.role === UserRole.ADMIN;
    if (dto.role !== undefined && dto.role !== before.role) {
      this.assertNotSelf(actor, id, 'เปลี่ยน role ของบัญชีตัวเองไม่ได้');
    }

    return this.prisma.$transaction(async (tx) => {
      if (demotesAdmin) await this.assertOtherActiveAdmin(tx, id);
      const after = await tx.user.update({
        where: { id },
        data: dto,
        select: userSelect,
      });
      await this.record(tx, actor, AuditAction.UPDATE, id, { before, after });
      return after;
    });
  }

  /** ระงับ: ปิดทุก session ทันที (access token ที่ออกไปแล้วใช้ต่อไม่ได้) */
  async suspend(id: string, actor: Actor) {
    this.assertNotSelf(actor, id, 'ระงับบัญชีตัวเองไม่ได้');
    const before = await this.findOne(id);
    if (before.status !== UserStatus.ACTIVE) {
      throw new BadRequestException('ระงับได้เฉพาะผู้ใช้ที่ใช้งานอยู่');
    }
    await this.setStatus(before, UserStatus.SUSPENDED, actor);
    return { message: 'ระงับการใช้งานผู้ใช้แล้ว' };
  }

  async activate(id: string, actor: Actor) {
    const before = await this.findOne(id);
    if (before.status !== UserStatus.SUSPENDED) {
      throw new BadRequestException('เปิดใช้งานได้เฉพาะผู้ใช้ที่ถูกระงับ');
    }
    await this.setStatus(before, UserStatus.ACTIVE, actor);
    return { message: 'เปิดใช้งานผู้ใช้แล้ว' };
  }

  /** soft delete: ปล่อยอีเมล (email_key = null) ให้สร้างบัญชีใหม่ด้วยอีเมลเดิมได้ (เป็น row ใหม่) */
  async remove(id: string, actor: Actor) {
    this.assertNotSelf(actor, id, 'ลบบัญชีตัวเองไม่ได้');
    const before = await this.findOne(id);

    await this.prisma.$transaction(async (tx) => {
      if (before.role === UserRole.ADMIN)
        await this.assertOtherActiveAdmin(tx, id);
      // deleted_at: null กัน 2 request ลบพร้อมกัน
      const { count } = await tx.user.updateMany({
        where: { id, deleted_at: null },
        data: {
          deleted_at: new Date(),
          email_key: null,
          status: UserStatus.SUSPENDED,
        },
      });
      if (count === 0) throw new NotFoundException('ไม่พบผู้ใช้');
      await this.sessions.revokeAllForUser(id, tx);
      await this.record(tx, actor, AuditAction.DELETE, id, { before });
    });
    return { message: 'ลบผู้ใช้แล้ว' };
  }

  private async setStatus(
    before: UserResponse,
    status: UserStatus,
    actor: Actor,
  ) {
    await this.prisma.$transaction(async (tx) => {
      if (status === UserStatus.SUSPENDED && before.role === UserRole.ADMIN) {
        await this.assertOtherActiveAdmin(tx, before.id);
      }
      const after = await tx.user.update({
        where: { id: before.id },
        data: { status },
        select: userSelect,
      });
      if (status === UserStatus.SUSPENDED) {
        await this.sessions.revokeAllForUser(before.id, tx);
      }
      await this.record(tx, actor, AuditAction.UPDATE, before.id, {
        before,
        after,
      });
    });
  }

  /** อีเมลซ้ำเฉพาะ row ที่ยังถือครองอีเมล (ถูกลบแล้ว = สร้างใหม่ได้) */
  private async assertEmailAvailable(email: string) {
    const existing = await this.prisma.user.findUnique({
      where: { email_key: email },
      select: { id: true },
    });
    if (existing) throw new ConflictException('อีเมลนี้มีอยู่ในระบบแล้ว');
  }

  private assertNotSelf(actor: Actor, targetId: string, message: string) {
    if (actor.id === targetId) throw new ForbiddenException(message);
  }

  /** ต้องเหลือ ADMIN ที่ใช้งานได้อย่างน้อย 1 คนนอกจาก targetId (เรียกใน transaction ของการเปลี่ยนแปลง) */
  private async assertOtherActiveAdmin(
    tx: Prisma.TransactionClient,
    targetId: string,
  ) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LAST_ADMIN_LOCK}))`;
    const others = await tx.user.count({
      where: {
        id: { not: targetId },
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
        deleted_at: null,
      },
    });
    if (others === 0) {
      throw new ForbiddenException(
        'ต้องมี ADMIN ที่ใช้งานได้อย่างน้อย 1 คน: ลบ / ระงับ / เปลี่ยน role ของ ADMIN คนสุดท้ายไม่ได้',
      );
    }
  }

  private record(
    tx: Prisma.TransactionClient,
    actor: Actor,
    action: AuditAction,
    userId: string,
    snapshot: { before?: UserResponse; after?: UserResponse },
  ) {
    return this.audit.record(tx, {
      actor_id: actor.id,
      action,
      entity_type: AUDIT_ENTITY.USER,
      entity_id: userId,
      ...snapshot,
    });
  }
}
