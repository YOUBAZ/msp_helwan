import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { CalendarController } from './calendar.controller';
import { CalendarService } from './calendar.service';

@Module({
  imports: [AccessModule],
  controllers: [CalendarController],
  providers: [CalendarService],
})
export class CalendarModule {}
