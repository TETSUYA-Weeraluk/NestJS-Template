import { z } from 'zod';

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

/**
 * query ของ list ที่แบ่งหน้า: ?page=1&limit=20&search=...&sort=created_at&order=desc
 * ไม่ส่ง page / limit = หน้า 1 ทีละ DEFAULT_PAGE_LIMIT (ทุก list แบ่งหน้าเสมอ ไม่ดึงทั้งตาราง)
 *
 * @param sortable column ที่ให้เรียงได้ (ตัวแรก = ค่าเริ่มต้น)
 * @example `paginationQuerySchema(['created_at', 'email'])`
 */
export function paginationQuerySchema<
  const S extends readonly [string, ...string[]],
>(sortable: S) {
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_LIMIT)
      .default(DEFAULT_PAGE_LIMIT),
    search: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(sortable).default(sortable[0] as S[number]),
    order: z.enum(['asc', 'desc']).default('desc'),
  });
}

export const PaginationMetaSchema = z.object({
  page: z.number().int(),
  limit: z.number().int(),
  /** จำนวนแถวทั้งหมดที่ตรงเงื่อนไข */
  count: z.number().int(),
  totalPages: z.number().int(),
});

export type PaginationMeta = z.infer<typeof PaginationMetaSchema>;

/** schema ของ response แบบแบ่งหน้า (SuccessResponseInterceptor ยก meta ขึ้นไประดับเดียวกับ data) */
export function paginatedSchema<T extends z.ZodType>(item: T) {
  return z.object({
    data: z.array(item),
    meta: PaginationMetaSchema,
  });
}

export type Paginated<T> = { data: T[]; meta: PaginationMeta };
