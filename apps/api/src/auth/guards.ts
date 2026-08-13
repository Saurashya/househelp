import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { UserRole } from '@househelp/contracts';
import { IS_PUBLIC, POLICY, ROLES } from './decorators';
import { can, type PolicyAction } from './policy/can';
import type { AuthUser } from './jwt.strategy';

/** Registered globally: every route is authenticated unless marked @Public(). */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(ctx: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    return isPublic ? true : super.canActivate(ctx);
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[]>(ROLES, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required?.length) return true;

    const { user } = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
    if (!user || !required.includes(user.role)) throw new ForbiddenException();
    return true;
  }
}

/**
 * Coarse gate only: it runs before the handler, so it sees the route params but not
 * the target row. Actions whose rule depends on ownership re-check with `can()`
 * once the row is loaded — the guard's job is to reject the obvious cases early.
 */
@Injectable()
export class PolicyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const action = this.reflector.getAllAndOverride<PolicyAction>(POLICY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!action) return true;

    const req = ctx.switchToHttp().getRequest<{
      user?: AuthUser;
      params: Record<string, string>;
    }>();
    if (!req.user) throw new ForbiddenException();

    const OWNERSHIP_DECIDED_LATER: PolicyAction[] = [
      'file:read',
      'job:read',
      'job:chat',
      'job:rate',
      'job:dispute',
      'business:manage',
    ];
    if (OWNERSHIP_DECIDED_LATER.includes(action)) return true;

    if (!can(req.user, action, { params: req.params })) throw new ForbiddenException();
    return true;
  }
}
