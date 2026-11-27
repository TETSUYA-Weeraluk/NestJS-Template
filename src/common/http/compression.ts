import compression from 'compression';
import type { Request, RequestHandler, Response } from 'express';

/** response เล็กกว่านี้ไม่บีบอัด (ไม่คุ้ม CPU) */
export const COMPRESSION_THRESHOLD_BYTES = 1024;

/** gzip ทุก response ที่บีบอัดได้ ยกเว้น SSE: การบีบอัด buffer ข้อมูลไว้ ทำให้ event ไม่ถึงหน้าบ้านทันที */
export function shouldCompress(req: Request, res: Response) {
  const accept = req.headers.accept ?? '';
  const contentType = String(res.getHeader('Content-Type') ?? '');
  if (
    accept.includes('text/event-stream') ||
    contentType.includes('text/event-stream')
  ) {
    return false;
  }
  return compression.filter(req, res);
}

export function compressionMiddleware(): RequestHandler {
  return compression({
    filter: shouldCompress,
    threshold: COMPRESSION_THRESHOLD_BYTES,
  });
}
