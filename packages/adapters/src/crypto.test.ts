import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptBuffer, encryptBuffer } from './crypto';

const key = randomBytes(32);

describe('AES-256-GCM file encryption', () => {
  it('round-trips', () => {
    const plain = Buffer.from('citizenship card bytes');
    expect(decryptBuffer(encryptBuffer(plain, key), key).equals(plain)).toBe(true);
  });

  it('never produces the same ciphertext twice for the same input', () => {
    const plain = Buffer.from('same input');
    expect(encryptBuffer(plain, key).equals(encryptBuffer(plain, key))).toBe(false);
  });

  it('rejects tampered ciphertext instead of returning garbage', () => {
    const blob = encryptBuffer(Buffer.from('secret'), key);
    blob[blob.length - 1] ^= 0xff;
    expect(() => decryptBuffer(blob, key)).toThrow();
  });

  it('rejects the wrong key', () => {
    const blob = encryptBuffer(Buffer.from('secret'), key);
    expect(() => decryptBuffer(blob, randomBytes(32))).toThrow();
  });

  it('rejects a key that is not 32 bytes', () => {
    expect(() => encryptBuffer(Buffer.from('x'), randomBytes(16))).toThrow(/32 bytes/);
  });
});
