import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TelegramWebAppUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  photo_url?: string;
  allows_write_to_pm?: boolean;
}

export interface ValidatedInitData {
  user: TelegramWebAppUser;
  authDate: number;
  startParam?: string;
  queryId?: string;
  hash: string;
}

/**
 * Проверка Telegram WebApp initData (core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app):
 * secret_key = HMAC_SHA256(key="WebAppData", msg=bot_token)
 * hash == hex(HMAC_SHA256(key=secret_key, msg=data_check_string))
 */
export function validateInitData(initData: string, botToken: string, maxAgeSec: number): ValidatedInitData {
  if (!initData || initData.length > 4096) throw new Error('initData missing or too long');
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('hash missing');
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(dataCheckString).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('bad signature');

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) throw new Error('auth_date missing');
  const now = Math.floor(Date.now() / 1000);
  if (authDate > now + 60) throw new Error('auth_date in the future');
  if (now - authDate > maxAgeSec) throw new Error('initData expired');

  const userRaw = params.get('user');
  if (!userRaw) throw new Error('user missing');
  const user = JSON.parse(userRaw) as TelegramWebAppUser;
  if (!user || typeof user.id !== 'number') throw new Error('user invalid');

  return {
    user,
    authDate,
    startParam: params.get('start_param') ?? undefined,
    queryId: params.get('query_id') ?? undefined,
    hash,
  };
}
