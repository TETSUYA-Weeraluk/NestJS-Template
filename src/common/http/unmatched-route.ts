import type { Request } from 'express';

/**
 * 404 เพราะไม่มี route ตรงเลย (เช่น bot / scanner ยิง path สุ่ม)
 * Express ตั้ง req.route เมื่อเจอ handler ที่ตรง ไม่มี = ตกไปที่ not-found handler
 * ต่างจาก 404 ของ handler จริง (เช่น "ไม่พบผู้ใช้") ที่ยังต้อง warn ตามปกติ
 */
export function isUnmatchedRoute(req: Request, status: number) {
  return status === 404 && !(req as Request & { route?: unknown }).route;
}
