import type { AuthUser } from '../jwt.strategy';

/**
 * Row-level authorisation lives here and nowhere else (§14.5). A controller must
 * never inline an ownership check — that is how one endpoint ends up with a subtly
 * different rule from its neighbour.
 */
export type PolicyAction =
  | 'auth:self'
  | 'file:read'
  | 'job:read'
  | 'job:chat'
  | 'job:rate'
  | 'job:dispute'
  | 'offer:accept'
  | 'business:manage'
  | 'admin:any';

export interface PolicyContext {
  /** Route params, already parsed. */
  readonly params: Record<string, string>;
  /** Resolved owner of the target row, when the caller looked it up. */
  readonly ownerUserId?: string;
  readonly ownerBusinessId?: string;
}

const isOps = (u: AuthUser): boolean => u.role === 'OPS' || u.role === 'SUPERADMIN';

/**
 * Fail closed. An action with no rule is denied, so adding a `@Policy('thing:new')`
 * without writing its rule breaks loudly in tests rather than quietly allowing
 * everyone.
 */
export function can(user: AuthUser, action: PolicyAction, ctx: PolicyContext): boolean {
  switch (action) {
    case 'auth:self':
      return true; // authenticated is the whole requirement

    case 'admin:any':
      return isOps(user);

    case 'file:read':
      // Ops can read anything (they arbitrate disputes); everyone else only their
      // own files. Every ID_DOC read is logged regardless (§14.2).
      return isOps(user) || ctx.ownerUserId === user.userId;

    case 'job:read':
      return (
        isOps(user) ||
        ctx.ownerUserId === user.userId ||
        (!!user.businessId && ctx.ownerBusinessId === user.businessId)
      );

    // Chat, rating and disputes are all "am I one of the two parties to this job".
    // Ops is deliberately excluded from chat: they read the raw bodies through the
    // dispute workspace, where the access is logged (§14.4).
    case 'job:chat':
      return (
        ctx.ownerUserId === user.userId ||
        (!!user.businessId && ctx.ownerBusinessId === user.businessId)
      );

    case 'job:rate':
    case 'job:dispute':
      return (
        isOps(user) ||
        ctx.ownerUserId === user.userId ||
        (!!user.businessId && ctx.ownerBusinessId === user.businessId)
      );

    case 'offer:accept':
      return user.role === 'PROVIDER_ADMIN' && !!user.businessId;

    case 'business:manage':
      return (
        isOps(user) ||
        (user.role === 'PROVIDER_ADMIN' &&
          !!user.businessId &&
          ctx.ownerBusinessId === user.businessId)
      );

    default:
      return false;
  }
}
