import { z } from 'zod';
import { Uuid } from './primitives';

export const SendChatMessage = z.object({
  body: z.string().min(1).max(2000),
});
export type SendChatMessage = z.infer<typeof SendChatMessage>;

/**
 * `bodyRaw` is deliberately absent. It exists in the database as ops evidence and
 * must never be serialised to any client (§14.4) — a view that carries it is the
 * redaction failing silently.
 */
export const ChatMessageView = z.object({
  id: z.string(),
  jobId: Uuid,
  senderUserId: Uuid,
  mine: z.boolean(),
  body: z.string(),
  flagged: z.boolean(),
  createdAt: z.string().datetime(),
});
export type ChatMessageView = z.infer<typeof ChatMessageView>;
