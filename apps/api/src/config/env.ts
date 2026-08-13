import { z } from 'zod';

/**
 * Every environment variable the API reads, validated once at boot. A missing
 * FILE_ENC_KEY or a wildcard WEB_ORIGIN must stop the process, not surface as a
 * 500 three weeks later.
 */
export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3001),

  DATABASE_URL: z.string().url(),

  WEB_ORIGIN: z.string().url(),
  COOKIE_DOMAIN: z.string().min(1),

  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  ACCESS_TOKEN_TTL_S: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_S: z.coerce.number().int().positive().default(2_592_000),

  STORAGE_ROOT: z.string().min(1),
  /** 32 bytes, base64. AES-256-GCM for ID documents (§14.2). Never in the repo. */
  FILE_ENC_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'FILE_ENC_KEY must be 32 bytes base64'),

  SMS_PROVIDER: z.enum(['FAKE', 'SPARROW']).default('FAKE'),
  SPARROW_TOKEN: z.string().optional(),
  SPARROW_FROM: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${issues.join('\n')}`);
  }
  if (parsed.data.SMS_PROVIDER === 'SPARROW' && !parsed.data.SPARROW_TOKEN) {
    throw new Error('Invalid environment:\n  SPARROW_TOKEN: required when SMS_PROVIDER=SPARROW');
  }
  return parsed.data;
}
