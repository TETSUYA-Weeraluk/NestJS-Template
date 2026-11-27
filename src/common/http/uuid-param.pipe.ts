import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

/** UUID ทุก version (id ของแอปเป็น uuid v7) */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ตรวจ path param ที่เป็น id: ไม่ใช่ UUID = 400 (ไม่ส่งค่าแปลก ๆ ลง DB แล้วได้ 500) */
@Injectable()
export class UuidParamPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (typeof value !== 'string' || !UUID.test(value)) {
      throw new BadRequestException('รหัสอ้างอิงไม่ถูกต้อง');
    }
    return value.toLowerCase();
  }
}
