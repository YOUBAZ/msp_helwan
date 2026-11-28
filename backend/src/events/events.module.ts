import { Module } from '@nestjs/common';
import { CommitteesModule } from '../committees/committees.module';
import { MediaModule } from '../media/media.module';
import {
  AdminInterviewScheduleController,
  AdminInterviewsController,
  InterviewCalendarsController,
  PublicInterviewsController,
  TicketInterviewsController,
} from './interviews/interviews.controller';
import { InterviewsService } from './interviews/interviews.service';
import {
  AdminEventsController,
  BoardRegistrationsController,
  PublicEventsController,
  TicketsController,
} from './events.controller';
import { EventsService } from './events.service';
import { PointsModule } from '../points/points.module';
import { RegistrationsService } from './registrations.service';
import { RemindersController } from './reminders.controller';

@Module({
  imports: [MediaModule, PointsModule, CommitteesModule],
  controllers: [
    PublicEventsController,
    TicketsController,
    AdminEventsController,
    BoardRegistrationsController,
    RemindersController,
    InterviewCalendarsController,
    AdminInterviewScheduleController,
    AdminInterviewsController,
    PublicInterviewsController,
    TicketInterviewsController,
  ],
  providers: [EventsService, RegistrationsService, InterviewsService],
  exports: [InterviewsService],
})
export class EventsModule {}
