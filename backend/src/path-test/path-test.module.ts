import { Module } from '@nestjs/common';
import { CommitteesModule } from '../committees/committees.module';
import { PublicPathTestController } from './path-test.controller';
import { PathTestService } from './path-test.service';

/** "Find your path": a per-season interest test that suggests committees. */
@Module({
  imports: [CommitteesModule],
  controllers: [PublicPathTestController],
  providers: [PathTestService],
})
export class PathTestModule {}
