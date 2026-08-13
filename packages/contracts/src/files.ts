import { z } from 'zod';
import { Uuid } from './primitives';
import { FileKind } from './enums';

/**
 * Uploads are multipart, so the only thing Zod validates is the surrounding
 * metadata — the bytes are checked by magic number in the service (§14.3), because
 * a declared MIME type is a client claim, not evidence.
 */
export const UploadFileMeta = z.object({
  kind: FileKind,
  jobId: Uuid.optional(),
});
export type UploadFileMeta = z.infer<typeof UploadFileMeta>;

export const StoredFileView = z.object({
  id: Uuid,
  kind: FileKind,
  mime: z.string(),
  bytes: z.number().int(),
  createdAt: z.string().datetime(),
});
export type StoredFileView = z.infer<typeof StoredFileView>;
