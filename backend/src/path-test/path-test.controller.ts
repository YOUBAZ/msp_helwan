import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { Auth } from '../access/auth.guard';
import { Throttle } from '@nestjs/throttler';
import { PreviewDto, PublishDto, ResultDto, SaveTestDto } from './dto';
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

/** Managing each season's test. Requires "pathtest.manage". */
@Controller('admin')
@Auth('pathtest.manage')
export class AdminPathTestController {
  constructor(private readonly tests: PathTestService) {}

  @Get('path-tests/seasons')
  seasons() {
    return this.tests.adminSeasons();
  }

  @Get('seasons/:id/path-test')
  view(@Param('id', ParseUUIDPipe) id: string) {
    return this.tests.adminView(id);
  }

  @Put('seasons/:id/path-test')
  save(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveTestDto) {
    return this.tests.save(id, dto);
  }

  @Post('seasons/:id/path-test/publish')
  @HttpCode(200)
  publish(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishDto) {
    return this.tests.publish(id, dto.published);
  }

  @Post('seasons/:id/path-test/copy')
  copy(@Param('id', ParseUUIDPipe) id: string) {
    return this.tests.copy(id);
  }

  @Post('seasons/:id/path-test/preview')
  @HttpCode(200)
  preview(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PreviewDto) {
    return this.tests.preview(id, dto.answers);
  }
}
