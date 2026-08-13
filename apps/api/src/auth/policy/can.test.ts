import { describe, expect, it } from 'vitest';
import { can, type PolicyAction } from './can';
import type { AuthUser } from '../jwt.strategy';

const customer: AuthUser = { userId: 'u1', role: 'CUSTOMER' };
const provider: AuthUser = { userId: 'u2', role: 'PROVIDER_ADMIN', businessId: 'b1' };
const providerNoBusiness: AuthUser = { userId: 'u3', role: 'PROVIDER_ADMIN' };
const ops: AuthUser = { userId: 'u4', role: 'OPS' };

describe('can()', () => {
  it('denies an unknown action — the layer fails closed', () => {
    expect(can(ops, 'nope:invented' as PolicyAction, { params: {} })).toBe(false);
  });

  it('keeps admin actions to ops and superadmin', () => {
    expect(can(ops, 'admin:any', { params: {} })).toBe(true);
    expect(can({ ...ops, role: 'SUPERADMIN' }, 'admin:any', { params: {} })).toBe(true);
    expect(can(provider, 'admin:any', { params: {} })).toBe(false);
    expect(can(customer, 'admin:any', { params: {} })).toBe(false);
  });

  it('lets a user read only their own files, and ops read any', () => {
    expect(can(customer, 'file:read', { params: {}, ownerUserId: 'u1' })).toBe(true);
    expect(can(customer, 'file:read', { params: {}, ownerUserId: 'someone-else' })).toBe(false);
    expect(can(ops, 'file:read', { params: {}, ownerUserId: 'someone-else' })).toBe(true);
  });

  it('lets both sides of a job read it, and nobody else', () => {
    const ctx = { params: {}, ownerUserId: 'u1', ownerBusinessId: 'b1' };
    expect(can(customer, 'job:read', ctx)).toBe(true);
    expect(can(provider, 'job:read', ctx)).toBe(true);
    expect(can({ userId: 'u9', role: 'CUSTOMER' }, 'job:read', ctx)).toBe(false);
    expect(can({ userId: 'u9', role: 'PROVIDER_ADMIN', businessId: 'b9' }, 'job:read', ctx)).toBe(
      false,
    );
  });

  it('refuses offer acceptance without a business — a token cannot fake one', () => {
    expect(can(provider, 'offer:accept', { params: {} })).toBe(true);
    expect(can(providerNoBusiness, 'offer:accept', { params: {} })).toBe(false);
    expect(can(customer, 'offer:accept', { params: {} })).toBe(false);
    expect(can(ops, 'offer:accept', { params: {} })).toBe(false);
  });
});
