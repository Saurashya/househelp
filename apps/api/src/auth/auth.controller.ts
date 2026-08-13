import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { OtpRequest, OtpVerify, type AuthUserView } from '@househelp/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService } from './auth.service';
import { CurrentUser, Policy, Public } from './decorators';
import { ACCESS_COOKIE, REFRESH_COOKIE, type AuthUser } from './jwt.strategy';
import { RefreshInvalidException } from './auth.errors';
import type { IssuedTokens } from './tokens.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ otp: { ttl: 3_600_000, limit: 10 } })
  @Post('otp/request')
  @HttpCode(HttpStatus.NO_CONTENT)
  async requestOtp(@Body(new ZodValidationPipe(OtpRequest)) dto: OtpRequest): Promise<void> {
    await this.auth.requestOtp(dto.phone);
  }

  @Public()
  @Post('otp/verify')
  async verifyOtp(
    @Body(new ZodValidationPipe(OtpVerify)) dto: OtpVerify,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUserView> {
    const { user, tokens } = await this.auth.verifyOtp(dto.phone, dto.code);
    this.setCookies(res, tokens);
    return user;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.NO_CONTENT)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const presented = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!presented) throw new RefreshInvalidException();
    this.setCookies(res, await this.auth.refresh(presented));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const presented = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (presented) await this.auth.logout(presented);
    this.clearCookies(res);
  }

  @Policy('auth:self')
  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<AuthUserView> {
    return this.auth.currentUser(user.userId);
  }

  private cookieBase() {
    return {
      httpOnly: true,
      // In dev this is https://app.localhost through Caddy, so secure still holds
      // — that is exactly why Sprint 1 set the local domains up (§15).
      secure: true,
      sameSite: 'lax' as const,
      domain: this.config.getOrThrow<string>('COOKIE_DOMAIN'),
      path: '/',
    };
  }

  private setCookies(res: Response, t: IssuedTokens): void {
    res.cookie(ACCESS_COOKIE, t.accessToken, {
      ...this.cookieBase(),
      maxAge: t.accessMaxAgeMs,
    });
    res.cookie(REFRESH_COOKIE, t.refreshToken, {
      ...this.cookieBase(),
      maxAge: t.refreshMaxAgeMs,
      // The refresh cookie is only ever sent to the rotation endpoints.
      path: '/auth',
    });
  }

  private clearCookies(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, this.cookieBase());
    res.clearCookie(REFRESH_COOKIE, { ...this.cookieBase(), path: '/auth' });
  }
}
