import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Auth, Me } from '../../access/auth.guard';
import { networkKey } from '../../common/network';
import type { CurrentUser } from '../../access/current-user';
import {
  AdminBookDto,
  BlockDto,
  HoldDto,
  ResendDto,
  ScheduleDto,
  SlotTimeDto,
} from './dto';
import { InterviewsService } from './interviews.service';

/** Organisers: an event's interview schedule. Requires "interviews.manage". */
@Controller('admin/events')
@Auth('interviews.manage')
export class AdminInterviewScheduleController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get(':id/interview-schedule')
  view(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('seasonId') seasonId?: string,
  ) {
    return this.interviews.scheduleView(id, seasonId || undefined);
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
  @Post(':id/interviews')
  book(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminBookDto) {
    return this.interviews.adminBook(id, dto);
  }

  @Post(':id/interviews/resend')
  @HttpCode(200)
  resend(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ResendDto) {
    return this.interviews.resendDetails(id, dto.registrationIds);
  }
}

/** Organisers move or cancel any booking. Requires "interviews.manage". */
@Controller('admin/interviews')
@Auth('interviews.manage')
export class AdminInterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  @Put(':bookingId')
  move(
    @Param('bookingId', ParseUUIDPipe) id: string,
    @Body() dto: SlotTimeDto,
  ) {
    return this.interviews.adminMove(id, dto.startsAt);
  }

  @Delete(':bookingId')
  @HttpCode(204)
  cancel(@Param('bookingId', ParseUUIDPipe) id: string) {
    return this.interviews.adminCancel(id);
  }
}

/** Calendars: organisers and committee leaders (checked per event). */
@Controller('admin')
@Auth()
export class InterviewCalendarsController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get('interviews/mine')
  mine(@Me() me: CurrentUser) {
    return this.interviews.mine(me);
  }

  @Get('events/:id/interviews')
  view(@Param('id', ParseUUIDPipe) id: string, @Me() me: CurrentUser) {
    return this.interviews.boardView(id, me);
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
    @Ip() ip: string,
  ) {
    return this.interviews.hold(
      id,
      committeeId,
      dto.token,
      dto.startsAt,
      networkKey(ip),
    );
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
