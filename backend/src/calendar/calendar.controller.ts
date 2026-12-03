import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Auth, Me } from '../access/auth.guard';
import type { CurrentUser } from '../access/current-user';
import { CalendarService } from './calendar.service';
import { CreateCalendarEventDto, UpdateCalendarEventDto } from './dto';

@Controller('admin/calendar')
export class CalendarController {
  constructor(private readonly svc: CalendarService) {}

  @Get()
  @Auth()
  list(
    @Me() user: CurrentUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.list(user, from, to);
  }

  @Post()
  @Auth('calendar.manage')
  create(@Me() user: CurrentUser, @Body() dto: CreateCalendarEventDto) {
    return this.svc.create(user, dto);
  }

  @Patch(':id')
  @Auth('calendar.manage')
  update(
    @Me() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCalendarEventDto,
  ) {
    return this.svc.update(user, id, dto);
  }

  @Delete(':id')
  @Auth('calendar.manage')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(id);
  }
}
