import { Module } from '@nestjs/common';
import { CommitteesModule } from '../committees/committees.module';
import {
  AdminPathTestController,
  PublicPathTestController,
} from './path-test.controller';
import { PathTestService } from './path-test.service';

/** "Find your path": a per-season interest test that suggests committees. */
@Module({
  imports: [CommitteesModule],
  controllers: [PublicPathTestController, AdminPathTestController],
  providers: [PathTestService],
})
export class PathTestModule {}
