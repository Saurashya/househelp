import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { FileKind } from '@househelp/contracts';
import { decryptBuffer, encryptBuffer } from './crypto';

export interface StoredFileRef {
  readonly relPath: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly mime: string;
  readonly encrypted: boolean;
}

export interface StorageAdapter {
  put(kind: FileKind, buf: Buffer, mime: string): Promise<StoredFileRef>;
  getStream(ref: Pick<StoredFileRef, 'relPath' | 'encrypted'>): Promise<Readable>;
  delete(relPath: string): Promise<void>;
}

/** ID documents are the only thing encrypted at rest in Phase 1 (§14.2). */
const shouldEncrypt = (kind: FileKind): boolean => kind === 'ID_DOC';

/**
 * Phase 1: STORAGE_ROOT/{kind}/{yyyy}/{mm}/{uuid}. Phase 2 swaps in S3Storage —
 * same interface, one class (§14.1). STORAGE_ROOT lives on a separate mounted
 * volume so a container rebuild cannot wipe uploads.
 */
export class LocalDiskStorage implements StorageAdapter {
  constructor(
    private readonly root: string,
    private readonly encKey: Buffer,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async put(kind: FileKind, buf: Buffer, mime: string): Promise<StoredFileRef> {
    const at = this.now();
    const yyyy = String(at.getUTCFullYear());
    const mm = String(at.getUTCMonth() + 1).padStart(2, '0');
    const relPath = join(kind, yyyy, mm, randomUUID());
    const abs = join(this.root, relPath);

    const encrypted = shouldEncrypt(kind);
    const bytes = encrypted ? encryptBuffer(buf, this.encKey) : buf;

    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, bytes, { mode: 0o600 });

    return {
      relPath,
      bytes: buf.length,
      // Hash the plaintext so a re-encryption never changes a file's identity.
      sha256: createHash('sha256').update(buf).digest('hex'),
      mime,
      encrypted,
    };
  }

  async getStream(ref: Pick<StoredFileRef, 'relPath' | 'encrypted'>): Promise<Readable> {
    const abs = join(this.root, ref.relPath);
    if (!ref.encrypted) return createReadStream(abs);

    // GCM needs the whole blob to verify the tag; ID docs are small by policy.
    const { readFile } = await import('node:fs/promises');
    return Readable.from(decryptBuffer(await readFile(abs), this.encKey));
  }

  async delete(relPath: string): Promise<void> {
    await rm(join(this.root, relPath), { force: true });
  }
}
