import { Module } from '@nestjs/common';
import { CoreModule } from './common/core/core.module';
import { FeaturesModule } from './features/features.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [CoreModule, HealthModule, FeaturesModule],
})
export class AppModule {}
