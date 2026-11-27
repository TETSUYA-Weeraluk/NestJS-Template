import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';

/** รวม feature module ทั้งหมด: feature ใหม่เพิ่มที่นี่ (1 โฟลเดอร์ = 1 module ดู AGENTS.md) */
@Module({
  imports: [AuthModule, UsersModule],
})
export class FeaturesModule {}
