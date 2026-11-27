import { Global, Module } from '@nestjs/common';
import { MailOutboxService } from './mail-outbox.service';
import { MailWorkerService } from './mail-worker.service';
import { MailService } from './mail.service';

@Global()
@Module({
  providers: [MailService, MailOutboxService, MailWorkerService],
  exports: [MailService, MailWorkerService],
})
export class MailModule {}
