import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsISO8601,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ScheduleDto {
  @IsUUID()
  seasonId!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Pick 1–14 interview days.' })
  @ArrayMaxSize(14, { message: 'Pick 1–14 interview days.' })
  @Matches(DAY, { each: true, message: 'Days must be dates (YYYY-MM-DD).' })
  days!: string[];

  @Matches(HHMM, { message: 'Start time must look like 10:00.' })
  dayStart!: string;

  @Matches(HHMM, { message: 'End time must look like 16:00.' })
  dayEnd!: string;

  @IsInt()
  @Min(10, { message: 'Slots must be 10–120 minutes long.' })
  @Max(120, { message: 'Slots must be 10–120 minutes long.' })
  slotMinutes!: number;

  /** {committeeId: panels 1–10}; checked in the service. */
  @IsObject()
  panels!: Record<string, number>;

  @IsBoolean()
  open!: boolean;
}

export class BlockDto {
  @IsOptional()
  @IsUUID()
  committeeId!: string | null;

  @IsISO8601()
  startsAt!: string;
}

export class HoldDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,64}$/, { message: 'Invalid hold token.' })
  token!: string;

  @IsISO8601()
  startsAt!: string;
}

export class SlotTimeDto {
  @IsISO8601()
  startsAt!: string;
}

export class AdminBookDto {
  @IsUUID()
  registrationId!: string;

  @IsUUID()
  committeeId!: string;

  @IsISO8601()
  startsAt!: string;
}

export class ResendDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @IsUUID('all', { each: true })
  registrationIds?: string[];
}
