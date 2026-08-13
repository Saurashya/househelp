import { describe, expect, it } from 'vitest';
import { validateEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://app:app@localhost:5432/househelp',
  WEB_ORIGIN: 'https://app.localhost',
  COOKIE_DOMAIN: '.localhost',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  STORAGE_ROOT: './storage',
  FILE_ENC_KEY: Buffer.alloc(32, 7).toString('base64'),
};

describe('validateEnv', () => {
  it('accepts a complete environment and applies defaults', () => {
    const env = validateEnv(base);
    expect(env.API_PORT).toBe(3001);
    expect(env.SMS_PROVIDER).toBe('FAKE');
    expect(env.ACCESS_TOKEN_TTL_S).toBe(900);
  });

  it('refuses to boot without a database URL', () => {
    const rest: Record<string, unknown> = { ...base };
    delete rest.DATABASE_URL;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  // A short key silently weakens AES-256-GCM on citizenship-card images (§14.2).
  it('refuses a FILE_ENC_KEY that is not exactly 32 bytes', () => {
    expect(() => validateEnv({ ...base, FILE_ENC_KEY: Buffer.alloc(16).toString('base64') })).toThrow(
      /FILE_ENC_KEY/,
    );
  });

  it('refuses SPARROW without a token rather than dropping SMS on the floor', () => {
    expect(() => validateEnv({ ...base, SMS_PROVIDER: 'SPARROW' })).toThrow(/SPARROW_TOKEN/);
  });
});
