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
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Auth } from '../../access/auth.guard';
import { BlockDto, HoldDto, ScheduleDto, SlotTimeDto } from './dto';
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

/** Public: free interview times and 15-minute holds on the registration page. */
@Controller('events')
export class PublicInterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get(':id/interview-slots')
  slots(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('token') token?: string,
  ) {
    return this.interviews.publicSlots(id, token || undefined);
  }

  @Put(':id/interview-holds/:committeeId')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  hold(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('committeeId', ParseUUIDPipe) committeeId: string,
    @Body() dto: HoldDto,
  ) {
    return this.interviews.hold(id, committeeId, dto.token, dto.startsAt);
  }

  @Delete(':id/interview-holds/:committeeId')
  @HttpCode(204)
  release(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('committeeId', ParseUUIDPipe) committeeId: string,
    @Query('token') token = '',
  ) {
    return this.interviews.release(id, committeeId, token);
  }
}

/** Public, by ticket code: the candidate's own interviews. */
@Controller('tickets')
export class TicketInterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get(':code/interviews')
  view(@Param('code') code: string) {
    return this.interviews.ticketView(code);
  }

  @Put(':code/interviews/:committeeId')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  book(
    @Param('code') code: string,
    @Param('committeeId', ParseUUIDPipe) committeeId: string,
    @Body() dto: SlotTimeDto,
  ) {
    return this.interviews.bookByTicket(code, committeeId, dto.startsAt);
  }

  @Delete(':code/interviews/:committeeId')
  @HttpCode(204)
  cancel(
    @Param('code') code: string,
    @Param('committeeId', ParseUUIDPipe) committeeId: string,
  ) {
    return this.interviews.cancelByTicket(code, committeeId);
  }
}
