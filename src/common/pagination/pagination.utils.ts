import type { PaginationMeta } from './pagination.schema';

/** skip / take ของ Prisma จาก page / limit */
export function toSkipTake(query: { page: number; limit: number }) {
  return { skip: (query.page - 1) * query.limit, take: query.limit };
}

export function buildMeta(
  count: number,
  query: { page: number; limit: number },
): PaginationMeta {
  return {
    page: query.page,
    limit: query.limit,
    count,
    totalPages: Math.ceil(count / query.limit),
  };
}
