import { Injectable } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import type { AuthUserView, UserRole } from '@househelp/contracts';
import { Transactional } from '../common/transactional.decorator';
import { OtpService } from './otp.service';
import { TokensService, type IssuedTokens } from './tokens.service';
import { AccountSuspendedException, RefreshReuseDetectedException } from './auth.errors';

interface UserRow {
  id: string;
  role: UserRole;
  display_name: string;
  status: string;
  business_id: string | null;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly otp: OtpService,
    private readonly tokens: TokensService,
  ) {}

  @Transactional()
  async requestOtp(phone: string): Promise<void> {
    await this.otp.request(phone);
  }

  /**
   * Verify is also signup: a phone that verifies for the first time becomes a
   * CUSTOMER. Providers are promoted by ops after business verification — there is
   * no self-serve path to PROVIDER_ADMIN, and there should not be.
   */
  @Transactional()
  async verifyOtp(
    phone: string,
    code: string,
  ): Promise<{ user: AuthUserView; tokens: IssuedTokens }> {
    await this.otp.verify(phone, code);

    const db = this.txHost.db;

    await db.$executeRaw`
      insert into users (phone_e164, role, display_name, status)
      values (${phone}, 'CUSTOMER', ${phone}, 'ACTIVE')
      on conflict (phone_e164) do nothing`;

    const [user] = await db.$queryRaw<UserRow[]>`
      select u.id, u.role, u.display_name, u.status, pb.id as business_id
        from users u
        left join provider_businesses pb on pb.owner_user_id = u.id
       where u.phone_e164 = ${phone}`;

    if (!user) throw new AccountSuspendedException();
    if (user.status === 'SUSPENDED') throw new AccountSuspendedException();

    await db.$executeRaw`
      insert into customer_profiles (user_id) values (${user.id}::uuid)
      on conflict (user_id) do nothing`;

    const tokens = await this.tokens.issue({
      id: user.id,
      role: user.role,
      businessId: user.business_id,
    });

    return { user: this.toView(user), tokens };
  }

  /**
   * Deliberately NOT @Transactional: on reuse detection the revocation has to
   * commit even though the request then fails. Doing both in one transaction
   * rolls the revocation back and leaves the stolen family alive.
   */
  async refresh(presented: string): Promise<IssuedTokens> {
    try {
      return await this.txHost.run(() => this.tokens.rotate(presented));
    } catch (e) {
      if (e instanceof RefreshReuseDetectedException) {
        await this.txHost.run(() => this.tokens.revokeFamilyById(e.familyId));
      }
      throw e;
    }
  }

  @Transactional()
  async logout(presented: string): Promise<void> {
    await this.tokens.revokeFamily(presented);
  }

  async currentUser(userId: string): Promise<AuthUserView> {
    const [user] = await this.txHost.db.$queryRaw<UserRow[]>`
      select u.id, u.role, u.display_name, u.status, pb.id as business_id
        from users u
        left join provider_businesses pb on pb.owner_user_id = u.id
       where u.id = ${userId}::uuid`;

    if (!user) throw new AccountSuspendedException();
    return this.toView(user);
  }

  /** Never return a raw entity from a controller (§16) — this is the only mapper. */
  private toView(u: UserRow): AuthUserView {
    return {
      userId: u.id,
      role: u.role,
      displayName: u.display_name,
      businessId: u.business_id,
      status: u.status,
    };
  }
}
