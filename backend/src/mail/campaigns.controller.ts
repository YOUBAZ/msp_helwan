import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Auth, Me } from '../access/auth.guard';
import type { CurrentUser } from '../access/current-user';
import {
  AudienceDto,
  CreateCampaignDto,
  TestCampaignDto,
} from './campaigns.dto';
import { CampaignsService } from './campaigns.service';

@Controller('admin/mail')
@Auth('mail.send')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get('campaigns')
  list() {
    return this.campaigns.listCampaigns();
  }

  @Get('campaigns/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.getCampaign(id);
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: AudienceDto) {
    return this.campaigns.preview(dto);
  }

  @Post('test')
  @HttpCode(200)
  test(@Body() dto: TestCampaignDto, @Me() user: CurrentUser) {
    return this.campaigns.sendTest(dto, user);
  }

  @Post('campaigns')
  create(@Body() dto: CreateCampaignDto, @Me() user: CurrentUser) {
    return this.campaigns.createAndSend(dto, user);
  }

  @Post('campaigns/:id/process')
  @HttpCode(200)
  process(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.processCampaign(id);
  }

  @Post('campaigns/:id/retry')
  @HttpCode(200)
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.retryFailed(id);
  }
}
