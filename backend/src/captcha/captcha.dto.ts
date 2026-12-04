import { IsOptional, IsString, MaxLength } from 'class-validator';

/** For public forms: the answer from the website's "are you human?" widget. */
export class WithCaptchaDto {
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  captchaToken?: string;
}
