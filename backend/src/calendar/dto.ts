import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export const AUDIENCES = ['high_board', 'board', 'both'] as const;
export type CalendarAudience = (typeof AUDIENCES)[number];

export const CATEGORIES = ['meeting', 'event', 'deadline', 'other'] as const;
export type CalendarCategory = (typeof CATEGORIES)[number];

export const COLORS = [
  'blue',
  'orange',
  'green',
  'purple',
  'red',
  'slate',
] as const;
export type CalendarColor = (typeof COLORS)[number];

export class CreateCalendarEventDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsIn(AUDIENCES)
  audience!: CalendarAudience;

  @IsOptional()
  @IsIn(CATEGORIES)
  category?: CalendarCategory;

  @IsOptional()
  @IsIn(COLORS)
  color?: CalendarColor;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  location?: string;

  @IsOptional()
  @IsBoolean()
  allDay?: boolean;

  @IsDateString()
  startsAt!: string;

  @IsDateString()
  endsAt!: string;
}

export class UpdateCalendarEventDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsIn(AUDIENCES)
  audience?: CalendarAudience;

  @IsOptional()
  @IsIn(CATEGORIES)
  category?: CalendarCategory;

  @IsOptional()
  @IsIn(COLORS)
  color?: CalendarColor;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  location?: string;

  @IsOptional()
  @IsBoolean()
  allDay?: boolean;

  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsDateString()
  endsAt?: string;
}
