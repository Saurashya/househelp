import { z } from 'zod';
import { PhoneE164, Uuid } from './primitives';
import { UserRole } from './enums';

export const OtpRequest = z.object({ phone: PhoneE164 });
export type OtpRequest = z.infer<typeof OtpRequest>;

export const OtpVerify = z.object({
  phone: PhoneE164,
  code: z.string().regex(/^\d{6}$/),
});
export type OtpVerify = z.infer<typeof OtpVerify>;

export const AuthUserView = z.object({
  userId: Uuid,
  role: UserRole,
  displayName: z.string(),
  businessId: Uuid.nullable(),
  status: z.string(),
});
export type AuthUserView = z.infer<typeof AuthUserView>;

/** JWT claims (§15). Access tokens are 15 min; refresh is opaque and rotated. */
export const JwtPayload = z.object({
  sub: Uuid,
  role: UserRole,
  businessId: Uuid.optional(),
});
export type JwtPayload = z.infer<typeof JwtPayload>;
