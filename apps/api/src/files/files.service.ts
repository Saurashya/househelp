import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Readable } from 'node:stream';
import sharp from 'sharp';
import type { FileKind, StoredFileView, UploadFileMeta } from '@househelp/contracts';
import type { StorageAdapter } from '@househelp/adapters';
import { TransactionHost } from '@househelp/db';
import { FILE_STORAGE } from './files.constants';

interface FileMetadataRow {
  id: string;
  kind: FileKind;
  mime: string;
  bytes: number;
  owner_user_id: string | null;
  created_at: Date;
}

interface StoredFileRefRow {
  rel_path: string;
  encrypted: boolean;
}

interface ExpiredIdDocRow {
  id: string;
  rel_path: string;
}

export interface FileMetadata {
  readonly id: string;
  readonly kind: FileKind;
  readonly mime: string;
  readonly bytes: number;
  readonly ownerUserId?: string;
  readonly createdAt: Date;
}

type DetectedFile =
  | { readonly mime: 'image/jpeg' | 'image/png' | 'image/webp'; readonly image: true }
  | { readonly mime: 'application/pdf'; readonly image: false };

function detectFile(buf: Buffer): DetectedFile | undefined {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', image: true };
  }
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { mime: 'image/png', image: true };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', image: true };
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { mime: 'application/pdf', image: false };
  }
  return undefined;
}

@Injectable()
export class FilesService {
  constructor(
    private readonly txHost: TransactionHost,
    @Inject(FILE_STORAGE) private readonly storage: StorageAdapter,
  ) {}

  async upload(ownerUserId: string, meta: UploadFileMeta, input: Buffer): Promise<StoredFileView> {
    const detected = detectFile(input);
    if (!detected || (!detected.image && meta.kind !== 'ID_DOC')) {
      throw new BadRequestException({ code: 'INVALID_FILE_BYTES' });
    }

    let body = input;
    let mime: string = detected.mime;
    if (detected.image) {
      try {
        body = await sharp(input)
          .rotate()
          .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
      } catch {
        throw new BadRequestException({ code: 'INVALID_FILE_BYTES' });
      }
      mime = 'image/webp';
    }

    const ref = await this.storage.put(meta.kind, body, mime);
    try {
      const [row] = await this.txHost.db.$queryRaw<FileMetadataRow[]>`
        insert into stored_files
          (kind, rel_path, mime, bytes, sha256, encrypted, owner_user_id, job_id)
        values
          (${meta.kind}, ${ref.relPath}, ${ref.mime}, ${ref.bytes}, ${ref.sha256},
           ${ref.encrypted}, ${ownerUserId}::uuid, ${meta.jobId ?? null}::uuid)
        returning id, kind, mime, bytes, owner_user_id, created_at`;
      if (!row) throw new Error('stored_files insert returned no row');
      return this.toView(row);
    } catch (error) {
      await this.storage.delete(ref.relPath);
      throw error;
    }
  }

  async metadata(id: string): Promise<FileMetadata> {
    const [row] = await this.txHost.db.$queryRaw<FileMetadataRow[]>`
      select id, kind, mime, bytes, owner_user_id, created_at
        from stored_files
       where id = ${id}::uuid and bytes > 0`;
    if (!row) throw new NotFoundException({ code: 'FILE_NOT_FOUND' });
    return {
      id: row.id,
      kind: row.kind,
      mime: row.mime,
      bytes: row.bytes,
      ...(row.owner_user_id ? { ownerUserId: row.owner_user_id } : {}),
      createdAt: row.created_at,
    };
  }

  async decryptedStream(id: string): Promise<Readable> {
    const [row] = await this.txHost.db.$queryRaw<StoredFileRefRow[]>`
      select rel_path, encrypted from stored_files
       where id = ${id}::uuid and bytes > 0`;
    if (!row) throw new NotFoundException({ code: 'FILE_NOT_FOUND' });
    return this.storage.getStream({ relPath: row.rel_path, encrypted: row.encrypted });
  }

  async logAccess(fileId: string, userId: string, ip: string): Promise<void> {
    await this.txHost.db.$queryRaw`
      insert into file_access_log (file_id, user_id, ip)
      values (${fileId}::uuid, ${userId}::uuid, ${ip}::inet)`;
  }

  /** Purges verified ID images after 90 days while preserving verification time and hash. */
  async deleteExpiredIdDocs(): Promise<number> {
    const rows = await this.txHost.db.$queryRaw<ExpiredIdDocRow[]>`
      select distinct f.id, f.rel_path
        from stored_files f
        join customer_profiles cp on cp.id_doc_id = f.id
       where f.kind = 'ID_DOC'
         and f.bytes > 0
         and cp.verified_at <= now() - interval '90 days'`;

    let deleted = 0;
    for (const row of rows) {
      await this.storage.delete(row.rel_path);
      const changed = await this.txHost.db.$queryRaw<{ id: string }[]>`
        update stored_files
           set rel_path = '', bytes = 0
         where id = ${row.id}::uuid and bytes > 0
        returning id`;
      deleted += changed.length;
    }
    return deleted;
  }

  private toView(row: FileMetadataRow): StoredFileView {
    return {
      id: row.id,
      kind: row.kind,
      mime: row.mime,
      bytes: row.bytes,
      createdAt: row.created_at.toISOString(),
    };
  }
}

