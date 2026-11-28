import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { Auth } from '../../access/auth.guard';
import { BlockDto, ScheduleDto } from './dto';
import { InterviewsService } from './interviews.service';

/** Organisers: an event's interview schedule. Requires "interviews.manage". */
@Controller('admin/events')
@Auth('interviews.manage')
export class AdminInterviewScheduleController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get(':id/interview-schedule')
  view(@Param('id', ParseUUIDPipe) id: string) {
    return this.interviews.scheduleView(id);
  }

  @Put(':id/interview-schedule')
  save(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ScheduleDto) {
    return this.interviews.saveSchedule(id, dto);
  }

  @Post(':id/interview-blocks')
  block(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BlockDto) {
    return this.interviews.setBlock(id, dto, true);
  }

  @Delete(':id/interview-blocks')
  @HttpCode(204)
  unblock(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BlockDto) {
    return this.interviews.setBlock(id, dto, false);
  }
}
