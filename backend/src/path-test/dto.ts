import { IsInt, IsObject, IsString, MaxLength, Min } from 'class-validator';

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
