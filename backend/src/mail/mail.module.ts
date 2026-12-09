import { Global, Module } from '@nestjs/common';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { MailService } from './mail.service';

@Global()
@Module({
  controllers: [CampaignsController],
  providers: [MailService, CampaignsService],
  exports: [MailService, CampaignsService],
})
export class MailModule {}
