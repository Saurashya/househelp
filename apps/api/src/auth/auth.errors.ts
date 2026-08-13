import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';

export class OtpRateLimitedException extends HttpException {
  constructor() {
    super(
      { code: 'OTP_RATE_LIMITED', message: 'Too many codes requested. Try again in an hour.' },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Deliberately one error for "wrong code", "expired", "already used" and "no code
 * was ever sent". Distinguishing them hands an attacker a phone-number oracle.
 */
export class OtpInvalidException extends UnauthorizedException {
  constructor() {
    super({ code: 'OTP_INVALID', message: 'That code is not valid.' });
  }
}

export class RefreshInvalidException extends UnauthorizedException {
  constructor() {
    super({ code: 'REFRESH_INVALID', message: 'Session expired. Sign in again.' });
  }
}

/**
 * A replayed refresh token. Carries the family so the caller can revoke it in a
 * SEPARATE transaction — revoking inside the transaction that then throws would be
 * rolled back with it, and the thief's token would survive. Found by the rotation
 * test; do not "simplify" this back into one transaction.
 */
export class RefreshReuseDetectedException extends UnauthorizedException {
  constructor(readonly familyId: string) {
    super({ code: 'REFRESH_INVALID', message: 'Session expired. Sign in again.' });
  }
}

export class AccountSuspendedException extends ForbiddenException {
  constructor() {
    super({ code: 'ACCOUNT_SUSPENDED', message: 'This account is suspended.' });
  }
}
