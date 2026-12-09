import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (value.trim() || null) : value;

export const AUDIENCE_TYPES = ['event', 'subscribers', 'members', 'custom'] as const;
export type AudienceType = (typeof AUDIENCE_TYPES)[number];

export class EventAudienceFilterDto {
  @IsOptional()
  @IsIn(['confirmed', 'waitlisted', 'cancelled', 'all'])
  status?: 'confirmed' | 'waitlisted' | 'cancelled' | 'all';

  @IsOptional()
  @IsIn(['all', 'booked', 'not_booked', 'checked_in'])
  interviewFilter?: 'all' | 'booked' | 'not_booked' | 'checked_in';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('4', { each: true })
  registrationIds?: string[];
}

export class CustomRecipientDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Each custom recipient must have a valid email.' })
  @MaxLength(254)
  email!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class AudienceDto {
  @IsIn(AUDIENCE_TYPES)
  audienceType!: AudienceType;

  @IsOptional()
  @IsUUID('4')
  eventId?: string;

  @IsOptional()
  @IsBoolean()
  includeTicketQr?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => EventAudienceFilterDto)
  eventFilter?: EventAudienceFilterDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CustomRecipientDto)
  customRecipients?: CustomRecipientDto[];
}

export class TestCampaignDto {
  @Transform(trim)
  @IsString()
  @Length(2, 160, { message: 'Subject must be 2–160 characters.' })
  subject!: string;

  @Transform(trim)
  @IsString()
  @Length(2, 160, { message: 'Heading must be 2–160 characters.' })
  heading!: string;

  @Transform(trim)
  @IsString()
  @Length(2, 10000, { message: 'Message body must be 2–10000 characters.' })
  body!: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(60)
  buttonLabel?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'Button URL must be a valid http(s) URL.' },
  )
  @MaxLength(500)
  buttonUrl?: string | null;

  @IsOptional()
  @IsUUID('4')
  eventId?: string;

  @IsOptional()
  @IsBoolean()
  includeTicketQr?: boolean;
}

export class CreateCampaignDto extends AudienceDto {
  @Transform(trim)
  @IsString()
  @Length(2, 160, { message: 'Subject must be 2–160 characters.' })
  subject!: string;

  @Transform(trim)
  @IsString()
  @Length(2, 160, { message: 'Heading must be 2–160 characters.' })
  heading!: string;

  @Transform(trim)
  @IsString()
  @Length(2, 10000, { message: 'Message body must be 2–10000 characters.' })
  body!: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(60)
  buttonLabel?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'Button URL must be a valid http(s) URL.' },
  )
  @MaxLength(500)
  buttonUrl?: string | null;
}
