import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  NotEquals,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const POINTS_RANGE = 'Points must be a whole number from -100 to 100.';

export class AwardDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one person.' })
  @ArrayMaxSize(50, {
    message: 'You can give points to up to 50 people at once.',
  })
  @ArrayUnique({ message: 'The same person is chosen twice.' })
  @IsUUID('4', { each: true })
  userIds!: string[];

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsInt({ message: POINTS_RANGE })
  @Min(-100, { message: POINTS_RANGE })
  @Max(100, { message: POINTS_RANGE })
  @NotEquals(0, { message: 'Points can’t be 0.' })
  points!: number;

  @Transform(trim)
  @IsString()
  @Length(1, 300, { message: 'Please give a reason (up to 300 characters).' })
  reason!: string;
}

export class RevokeDto {
  @Transform(trim)
  @IsString()
  @Length(1, 300, {
    message: 'Please say why you are revoking it (up to 300 characters).',
  })
  reason!: string;
}

export class CategoryDto {
  @Transform(trim)
  @IsString()
  @Length(2, 60, { message: 'Category name must be 2–60 characters.' })
  name!: string;

  @IsInt({ message: POINTS_RANGE })
  @Min(-100, { message: POINTS_RANGE })
  @Max(100, { message: POINTS_RANGE })
  defaultPoints!: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateCategoryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 60, { message: 'Category name must be 2–60 characters.' })
  name?: string;

  @IsOptional()
  @IsInt({ message: POINTS_RANGE })
  @Min(-100, { message: POINTS_RANGE })
  @Max(100, { message: POINTS_RANGE })
  defaultPoints?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class MoveDto {
  @IsIn(['up', 'down'])
  direction!: 'up' | 'down';
}
