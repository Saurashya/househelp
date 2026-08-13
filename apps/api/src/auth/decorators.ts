import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { UserRole } from '@househelp/contracts';
import type { PolicyAction } from './policy/can';
import type { AuthUser } from './jwt.strategy';

export const IS_PUBLIC = 'auth:public';
export const ROLES = 'auth:roles';
export const POLICY = 'auth:policy';

/**
 * The JWT guard is global and fails closed, so an endpoint is authenticated unless
 * it says otherwise. Forgetting a guard should never be what opens a route.
 */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES, roles);

export const Policy = (action: PolicyAction) => SetMetadata(POLICY, action);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest<{ user: AuthUser }>().user,
);
