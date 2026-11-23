import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** An explorer's finished test: {questionId: answerId}. */
export class ResultDto {
  @IsInt()
  @Min(1)
  season!: number;

  /** The `version` the test was served with; a mismatch means it changed. */
  @IsString()
  @MaxLength(40)
  version!: string;

  @IsObject()
  answers!: Record<string, string>;
}

export class PreviewDto {
  @IsObject()
  answers!: Record<string, string>;
}

export class PointsDto {
  @IsUUID()
  committeeId!: string;

  @IsInt()
  @Min(1, { message: 'Points must be 1–5.' })
  @Max(5, { message: 'Points must be 1–5.' })
  points!: number;
}

export class AnswerDto {
  @IsUUID()
  id!: string;

  @Transform(trim)
  @IsString()
  @Length(1, 120, { message: 'Each answer must be 1–120 characters.' })
  text!: string;

  @IsArray()
  // Each committee at most once (checked in the service); 30 is a sanity cap.
  @ArrayMaxSize(30, {
    message: 'An answer can give points to at most 30 committees.',
  })
  @ValidateNested({ each: true })
  @Type(() => PointsDto)
  points!: PointsDto[];
}

export class QuestionDto {
  @IsUUID()
  id!: string;

  @Transform(trim)
  @IsString()
  @Length(1, 200, { message: 'Each question must be 1–200 characters.' })
  text!: string;

  @IsArray()
  @ArrayMinSize(2, { message: 'Each question needs 2–6 answers.' })
  @ArrayMaxSize(6, { message: 'Each question needs 2–6 answers.' })
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers!: AnswerDto[];
}

export class SaveTestDto {
  @Transform(trim)
  @IsString()
  @MaxLength(500, { message: 'The intro can be at most 500 characters.' })
  intro!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'The test needs 1–30 questions.' })
  @ArrayMaxSize(30, { message: 'The test needs 1–30 questions.' })
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
}

export class PublishDto {
  @IsBoolean()
  published!: boolean;
}
