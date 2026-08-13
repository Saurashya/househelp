import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { TransactionHost } from '@househelp/db';
import type { JwtPayload, UserRole } from '@househelp/contracts';
import { RefreshInvalidException, RefreshReuseDetectedException } from './auth.errors';

export interface IssuedTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessMaxAgeMs: number;
  readonly refreshMaxAgeMs: number;
}

interface RefreshRow {
  id: string;
  user_id: string;
  family_id: string;
  revoked_at: Date | null;
  expires_at: Date;
}

/** Opaque, never a JWT: a refresh token must be revocable the instant it is replayed. */
const newOpaqueToken = (): string => randomBytes(32).toString('base64url');
const hash = (token: string): string => createHash('sha256').update(token).digest('hex');

@Injectable()
export class TokensService {
  constructor(
    private readonly txHost: TransactionHost,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private get accessTtlS(): number {
    return this.config.get<number>('ACCESS_TOKEN_TTL_S', 900);
  }

  private get refreshTtlS(): number {
    return this.config.get<number>('REFRESH_TOKEN_TTL_S', 2_592_000);
  }

  /** Starts a new token family — one per login. */
  async issue(user: {
    id: string;
    role: UserRole;
    businessId?: string | null;
  }): Promise<IssuedTokens> {
    return this.mint(user, randomUUID());
  }

  /**
   * Rotation with reuse detection (§15). A refresh token is single-use; presenting
   * a already-rotated one means the token was stolen, so the entire family dies and
   * every session derived from that login is cut. This is the session-theft tripwire
   * — do not "helpfully" downgrade it to a plain 401 without revocation.
   */
  async rotate(presented: string): Promise<IssuedTokens> {
    const db = this.txHost.db;

    const [row] = await db.$queryRaw<RefreshRow[]>`
      select id, user_id, family_id, revoked_at, expires_at
        from refresh_tokens
       where token_hash = ${hash(presented)}
       for update`;

    if (!row) throw new RefreshInvalidException();

    // Reuse: the revocation must outlive this transaction, so the caller does it.
    if (row.revoked_at !== null) throw new RefreshReuseDetectedException(row.family_id);

    if (row.expires_at.getTime() <= Date.now()) throw new RefreshInvalidException();

    const [user] = await db.$queryRaw<
      { id: string; role: UserRole; status: string; business_id: string | null }[]
    >`
      select u.id, u.role, u.status, pb.id as business_id
        from users u
        left join provider_businesses pb on pb.owner_user_id = u.id
       where u.id = ${row.user_id}::uuid`;

    if (!user) throw new RefreshInvalidException();

    // Burn the presented token in the same transaction that mints its replacement.
    await db.$executeRaw`
      update refresh_tokens set revoked_at = now() where id = ${row.id}::uuid`;

    return this.mint(
      { id: user.id, role: user.role, businessId: user.business_id },
      row.family_id,
    );
  }

  async revokeFamilyById(familyId: string): Promise<void> {
    await this.txHost.db.$executeRaw`
      update refresh_tokens set revoked_at = now()
       where family_id = ${familyId}::uuid and revoked_at is null`;
  }

  /** Logout: kills the whole family, not just the presented token. */
  async revokeFamily(presented: string): Promise<void> {
    await this.txHost.db.$executeRaw`
      update refresh_tokens set revoked_at = now()
       where family_id = (select family_id from refresh_tokens where token_hash = ${hash(presented)})
         and revoked_at is null`;
  }

  private async mint(
    user: { id: string; role: UserRole; businessId?: string | null },
    familyId: string,
  ): Promise<IssuedTokens> {
    const payload: JwtPayload = {
      sub: user.id,
      role: user.role,
      ...(user.businessId ? { businessId: user.businessId } : {}),
    };

    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: this.accessTtlS,
    });

    const refreshToken = newOpaqueToken();
    await this.txHost.db.$executeRaw`
      insert into refresh_tokens (user_id, token_hash, family_id, expires_at)
      values (${user.id}::uuid, ${hash(refreshToken)}, ${familyId}::uuid,
              now() + make_interval(secs => ${this.refreshTtlS}::int))`;

    return {
      accessToken,
      refreshToken,
      accessMaxAgeMs: this.accessTtlS * 1000,
      refreshMaxAgeMs: this.refreshTtlS * 1000,
    };
  }
}
