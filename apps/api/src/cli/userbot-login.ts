/**
 * CLI первичной авторизации подарочного аккаунта:
 *   node dist/cli/userbot-login.js
 * Спрашивает телефон, код и пароль 2FA, сохраняет StringSession в БД
 * зашифрованной (AES-256-GCM, SESSION_ENCRYPTION_KEY). Сессия не печатается.
 *
 * ВАЖНО: запускайте, когда основное приложение не держит подключение этой
 * сессии (новая сессия создаётся с нуля — конфликта AUTH_KEY_DUPLICATED нет,
 * но после записи перезапустите приложение, чтобы оно подхватило сессию).
 */
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { PrismaClient } from '@prisma/client';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { loadEnv } from '../config/env';
import { encryptAesGcm } from '../common/crypto';

async function main() {
  const env = loadEnv();
  if (!env.TG_API_ID || !env.TG_API_HASH || !env.SESSION_ENCRYPTION_KEY) {
    throw new Error('Нужны TG_API_ID, TG_API_HASH и SESSION_ENCRYPTION_KEY (или войдите из админки: «Подарочный аккаунт → Вход по коду»)');
  }
  const rl = createInterface({ input: stdin, output: stdout });
  const client = new TelegramClient(new StringSession(''), env.TG_API_ID, env.TG_API_HASH, { connectionRetries: 3 });
  client.setLogLevel('error' as never);
  await client.start({
    phoneNumber: async () => (await rl.question('Телефон подарочного аккаунта (+7...): ')).trim(),
    phoneCode: async () => (await rl.question('Код из Telegram: ')).trim(),
    password: async () => (await rl.question('Пароль 2FA (Enter, если нет): ')).trim(),
    onError: (err) => {
      stdout.write(`Ошибка: ${err.message}\n`);
    },
  });
  const session = (client.session as StringSession).save();
  const me = await client.getMe();
  await client.disconnect();
  rl.close();

  const prisma = new PrismaClient();
  const rec = (await prisma.giftAccountSession.findFirst({ where: { isActive: true } })) ?? (await prisma.giftAccountSession.create({ data: {} }));
  await prisma.giftAccountSession.update({
    where: { id: rec.id },
    data: { sessionEnc: encryptAesGcm(session, env.SESSION_ENCRYPTION_KEY), status: 'DISCONNECTED', username: (me as { username?: string }).username ?? null, lastError: null },
  });
  await prisma.$disconnect();
  stdout.write('Сессия сохранена в зашифрованном виде. Перезапустите приложение.\n');
}

main().catch((err) => {
  process.stderr.write(`Не удалось авторизоваться: ${String(err?.message ?? err)}\n`);
  process.exit(1);
});
