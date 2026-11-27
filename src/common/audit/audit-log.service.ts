import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { AuditAction } from '../../generated/prisma/enums';

/** ชื่อ entity ที่บันทึก audit log (เพิ่มเมื่อมี entity ใหม่ที่ admin จัดการ) */
export const AUDIT_ENTITY = {
  USER: 'USER',
} as const;
export type AuditEntity = (typeof AUDIT_ENTITY)[keyof typeof AUDIT_ENTITY];

export type AuditRecord = {
  /** null = ระบบทำเอง */
  actor_id: string | null;
  action: AuditAction;
  entity_type: AuditEntity;
  entity_id: string;
  /** snapshot ก่อนทำ (CREATE ไม่มี) ใช้รูป response ของ API (ไม่มีรหัสผ่าน / token) */
  before?: unknown;
  /** snapshot หลังทำ (DELETE ไม่มี) */
  after?: unknown;
};

/** แปลง snapshot เป็น JSON ล้วน (Date → ISO string) ก่อนเก็บ */
function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/**
 * บันทึกว่าใครทำ action อะไรกับ entity ไหน
 * เรียกใน transaction เดียวกับการเปลี่ยนแปลงข้อมูล: บันทึกไม่ได้ = การเปลี่ยนแปลง rollback ด้วย
 */
@Injectable()
export class AuditLogService {
  record(tx: Prisma.TransactionClient, record: AuditRecord) {
    return tx.auditLog.create({
      data: {
        actor_id: record.actor_id,
        action: record.action,
        entity_type: record.entity_type,
        entity_id: record.entity_id,
        before: toJson(record.before),
        after: toJson(record.after),
      },
      select: { id: true },
    });
  }
}
