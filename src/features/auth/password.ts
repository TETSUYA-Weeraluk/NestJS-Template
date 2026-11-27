import * as argon2 from 'argon2';

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return argon2.verify(hash, plain);
}

/**
 * hash ของรหัสผ่านสุ่มที่ไม่มีใครรู้: ใช้ตรวจเทียบตอนไม่พบบัญชี
 * ให้ login ของอีเมลที่ไม่มีอยู่ใช้เวลาเท่ากับอีเมลที่มี (กันเดาว่าอีเมลไหนมีบัญชีจากเวลาตอบ)
 */
let dummyHash: Promise<string> | undefined;
export function verifyAgainstDummy(plain: string): Promise<boolean> {
  dummyHash ??= hashPassword(`dummy-${Math.random()}`);
  return dummyHash.then((hash) => argon2.verify(hash, plain)).then(() => false);
}
