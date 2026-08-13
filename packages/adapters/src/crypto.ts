import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for ID documents at rest (§14.2). Layout: [12-byte IV][16-byte tag][ciphertext].
 * A leak of citizenship cards is a business-ending event in a market this small —
 * this is not the place to be clever or lazy.
 */
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function encryptBuffer(plain: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) throw new Error('FILE_ENC_KEY must be 32 bytes');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decryptBuffer(blob: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) throw new Error('FILE_ENC_KEY must be 32 bytes');
  const iv = blob.subarray(0, IV_BYTES);
  const tag = blob.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const body = blob.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

export const keyFromBase64 = (b64: string): Buffer => Buffer.from(b64, 'base64');
