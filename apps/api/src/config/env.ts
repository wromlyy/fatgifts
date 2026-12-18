import { z } from 'zod';

/**
 * Единая точка чтения конфигурации. Все переменные описаны в .env.example.
 * В production обязательные секреты проверяются при старте: процесс падает
 * с понятной ошибкой, а не работает в полусломанном виде.
 */

const csvIds = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().regex(/^\d+$/, 'ADMIN_IDS must be comma-separated numeric telegram ids')));

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(16).default(1),
  CLIENT_IP_HEADER: z.enum(['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip']).default('x-forwarded-for'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  BOT_TOKEN: optionalString,
  BOT_USERNAME: optionalString,
  WEBAPP_URL: optionalString,
  WEBHOOK_SECRET: optionalString,
  WEBHOOK_AUTO_SET: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // webhook — прод (Bothost, нужен HTTPS-домен); polling — Google Colab и локально, без домена.
  BOT_MODE: z.enum(['webhook', 'polling']).default('webhook'),

  // По умолчанию — SQLite в DATA_DIR (на Bothost это постоянный том /app/data).
  DATABASE_URL: optionalString,
  REDIS_URL: optionalString,

  ADMIN_IDS: csvIds,
  JWT_SECRET: optionalString,
  SESSION_ENCRYPTION_KEY: optionalString,

  TG_API_ID: z.coerce.number().int().positive().optional(),
  TG_API_HASH: optionalString,

  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().default('ru-central1'),
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_PUBLIC_URL: optionalString,
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  TURNSTILE_SITE_KEY: optionalString,
  TURNSTILE_SECRET: optionalString,

  DATA_DIR: z.string().default('/app/data'),
  BACKUP_CRON_HOUR_UTC: z.coerce.number().int().min(0).max(23).default(3),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(25_000),
});

export type Env = Omit<z.infer<typeof schema>, 'DATABASE_URL'> & { DATABASE_URL: string };

const REQUIRED_IN_PRODUCTION = [
  'BOT_TOKEN',
  'WEBAPP_URL',
  'WEBHOOK_SECRET',
  'JWT_SECRET',
] as const;

let cached: Env | undefined;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached && source === process.env) return cached;
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  const env = { ...parsed.data, DATABASE_URL: parsed.data.DATABASE_URL ?? `file:${parsed.data.DATA_DIR.replace(/\/$/, '')}/app.db` };
  // Prisma читает DATABASE_URL из окружения — подставляем путь по умолчанию и туда.
  if (source === process.env && !process.env.DATABASE_URL) process.env.DATABASE_URL = env.DATABASE_URL;
  const problems: string[] = [];

  if (env.NODE_ENV === 'production') {
    for (const key of REQUIRED_IN_PRODUCTION) {
      // В polling-режиме (Colab) домен и секрет webhook не нужны: Mini App просто будет недоступен без HTTPS.
      if (env.BOT_MODE === 'polling' && (key === 'WEBAPP_URL' || key === 'WEBHOOK_SECRET')) continue;
      if (!env[key]) problems.push(`${key} is required in production`);
    }
    if (env.ADMIN_IDS.length === 0) problems.push('ADMIN_IDS must contain at least one telegram id');
  }
  if (env.SESSION_ENCRYPTION_KEY && !/^[0-9a-fA-F]{64}$/.test(env.SESSION_ENCRYPTION_KEY)) {
    problems.push('SESSION_ENCRYPTION_KEY must be 64 hex chars (32 bytes for AES-256-GCM)');
  }
  if (env.JWT_SECRET && env.JWT_SECRET.length < 32) {
    problems.push('JWT_SECRET must be at least 32 characters');
  }
  if (env.WEBHOOK_SECRET && !/^[A-Za-z0-9_-]{16,256}$/.test(env.WEBHOOK_SECRET)) {
    problems.push('WEBHOOK_SECRET must be 16-256 chars of A-Z a-z 0-9 _ - (Telegram secret_token rules)');
  }
  if (env.WEBAPP_URL && !env.WEBAPP_URL.startsWith('https://') && env.NODE_ENV === 'production') {
    problems.push('WEBAPP_URL must be https:// in production (Telegram requires HTTPS)');
  }
  if ((env.TG_API_ID && !env.TG_API_HASH) || (!env.TG_API_ID && env.TG_API_HASH)) {
    problems.push('TG_API_ID and TG_API_HASH must be set together');
  }
  if (problems.length) throw new Error(`Invalid environment: ${problems.join('; ')}`);

  if (source === process.env) cached = env;
  return env;
}

/** Флаги доступности опциональных подсистем — для /health и логов старта. */
export function features(env: Env) {
  return {
    bot: Boolean(env.BOT_TOKEN),
    redis: Boolean(env.REDIS_URL),
    userbot: Boolean(env.TG_API_ID && env.TG_API_HASH), // либо API ID / hash, введённые в админке
    s3: Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY),
    turnstile: Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET),
    sqlite: env.DATABASE_URL.startsWith('file:'),
  };
}
