import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Auth, AuthAny, Me } from '../access/auth.guard';
import type { CurrentUser } from '../access/current-user';
import {
  AwardDto,
  CategoryDto,
  MoveDto,
  RevokeDto,
  UpdateCategoryDto,
} from './dto';
import { PointsService } from './points.service';

const season = () => new ParseIntPipe({ optional: true });

/** The Points page. Every signed-in member sees the leaderboard. */
@Controller('points')
export class PointsController {
  constructor(private readonly points: PointsService) {}

  @Get('seasons')
  @Auth()
  seasons() {
    return this.points.seasons();
  }

  @Get('leaderboard')
  @Auth()
  leaderboard(@Query('season', season()) n?: number) {
    return this.points.leaderboard(n);
  }

  @Get('me')
  @Auth()
  mine(@Me() me: CurrentUser, @Query('season', season()) n?: number) {
    return this.points.mine(me, n);
  }

  @Get('people')
  @Auth('points.award')
  people() {
    return this.points.people();
  }

  @Get('awards')
  @AuthAny('points.award', 'points.manage')
  awards(
    @Query('season', season()) n?: number,
    @Query('userId', new ParseUUIDPipe({ optional: true })) userId?: string,
  ) {
    return this.points.awards(n, userId);
  }

  @Post('awards')
  @Auth('points.award')
  award(@Me() me: CurrentUser, @Body() dto: AwardDto) {
    return this.points.award(me, dto);
  }

  @Post('awards/:id/revoke')
  @HttpCode(204)
  @AuthAny('points.award', 'points.manage')
  revoke(
    @Me() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevokeDto,
  ) {
    return this.points.revoke(me, id, dto.reason);
  }

  @Get('categories')
  @AuthAny('points.award', 'points.manage')
  categories() {
    return this.points.categories();
  }

  @Post('categories')
  @Auth('points.manage')
  createCategory(@Body() dto: CategoryDto) {
    return this.points.createCategory(dto);
  }

  @Patch('categories/:id')
  @Auth('points.manage')
  updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.points.updateCategory(id, dto);
  }

  @Delete('categories/:id')
  @HttpCode(204)
  @Auth('points.manage')
  removeCategory(@Param('id', ParseUUIDPipe) id: string) {
    return this.points.removeCategory(id);
  }

  @Post('categories/:id/move')
  @HttpCode(200)
  @Auth('points.manage')
  moveCategory(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDto) {
    return this.points.moveCategory(id, dto.direction);
  }
}
