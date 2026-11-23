import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ResultDto } from './dto';
import { PathTestService } from './path-test.service';

/** Public: the "Find your path" page. */
@Controller('path-test')
export class PublicPathTestController {
  constructor(private readonly tests: PathTestService) {}

  @Get()
  view() {
    return this.tests.publicTest();
  }

  @Post('result')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  result(@Body() dto: ResultDto) {
    return this.tests.result(dto.season, dto.version, dto.answers);
  }
}
