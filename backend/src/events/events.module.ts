import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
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
  imports: [MediaModule, PointsModule],
  controllers: [
    PublicEventsController,
    TicketsController,
    AdminEventsController,
    BoardRegistrationsController,
    RemindersController,
  ],
  providers: [EventsService, RegistrationsService],
})
export class EventsModule {}
