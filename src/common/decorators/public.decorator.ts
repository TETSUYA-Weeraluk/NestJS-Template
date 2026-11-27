import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'auth:public';

/** ไม่ต้องส่ง access token (ทุกเส้นต้อง login เป็นค่าเริ่มต้น) */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
