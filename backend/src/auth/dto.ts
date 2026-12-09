import {
  AuthSessionSchema,
  ChangePasswordRequestSchema,
  DeleteAccountBodySchema,
  ForgotPasswordRequestSchema,
  ImpersonateRequestSchema,
  LoginRequestSchema,
  ResendVerificationRequestSchema,
  ResetPasswordRequestSchema,
  SessionUserSchema,
  SignupRequestSchema,
  SignupResponseSchema,
  UpdateProfileRequestSchema,
  VerifyEmailRequestSchema,
  VerifyEmailResponseSchema,
} from '@repo/shared';
import { createZodDto } from 'nestjs-zod';

export class SignupRequestDto extends createZodDto(SignupRequestSchema) {}
export class LoginRequestDto extends createZodDto(LoginRequestSchema) {}
export class ImpersonateRequestDto extends createZodDto(ImpersonateRequestSchema) {}
export class ForgotPasswordRequestDto extends createZodDto(ForgotPasswordRequestSchema) {}
export class ResetPasswordRequestDto extends createZodDto(ResetPasswordRequestSchema) {}
export class VerifyEmailRequestDto extends createZodDto(VerifyEmailRequestSchema) {}
export class ResendVerificationRequestDto extends createZodDto(ResendVerificationRequestSchema) {}
export class UpdateProfileRequestDto extends createZodDto(UpdateProfileRequestSchema) {}
export class ChangePasswordRequestDto extends createZodDto(ChangePasswordRequestSchema) {}
export class DeleteAccountRequestDto extends createZodDto(DeleteAccountBodySchema) {}

export class AuthSessionDto extends createZodDto(AuthSessionSchema) {}
export class SignupResponseDto extends createZodDto(SignupResponseSchema) {}
export class VerifyEmailResponseDto extends createZodDto(VerifyEmailResponseSchema) {}
export class SessionUserDto extends createZodDto(SessionUserSchema) {}
