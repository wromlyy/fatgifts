/**
 * Импорт бинарного файла `.session` (SQLite) в StringSession gramJS.
 *
 * Поддерживаются два распространённых формата:
 *  - Telethon:  таблица sessions(dc_id, server_address, port, auth_key, takeout_id)
 *  - Pyrogram:  таблица sessions(dc_id, [api_id,] test_mode, auth_key, date, user_id, is_bot)
 *    (адрес DC в Pyrogram не хранится — берётся из таблицы продакшен-DC Telegram).
 *
 * Ключ авторизации (256 байт) переносится как есть; файл целиком нигде не сохраняется.
 */
import { join, dirname } from 'node:path';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { StringSession } from 'telegram/sessions';
import { AuthKey } from 'telegram/crypto/AuthKey';

export class SessionFileError extends Error {}

export interface ParsedSessionFile {
  format: 'telethon' | 'pyrogram';
  dcId: number;
  serverAddress: string;
  port: number;
  authKey: Buffer;
  /** user_id из файла Pyrogram (для сверки после входа). */
  userId: string | null;
  /** api_id, с которым создавалась сессия (только Pyrogram v2). */
  apiId: number | null;
}

/** Продакшен-DC Telegram (адреса из официальной конфигурации, порт 443). */
export const PRODUCTION_DCS: Record<number, string> = {
  1: '149.154.175.53',
  2: '149.154.167.51',
  3: '149.154.175.100',
  4: '149.154.167.91',
  5: '91.108.56.130',
};

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
export const MAX_SESSION_FILE_BYTES = 5 * 1024 * 1024;

let sqlPromise: Promise<SqlJsStatic> | null = null;
function sql(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    const dist = dirname(require.resolve('sql.js/dist/sql-wasm.wasm'));
    sqlPromise = initSqlJs({ locateFile: (f: string) => join(dist, f) });
  }
  return sqlPromise;
}

function toBuffer(v: unknown): Buffer | null {
  if (v instanceof Uint8Array) return Buffer.from(v);
  return null;
}

export async function parseSessionFile(file: Buffer): Promise<ParsedSessionFile> {
  if (!file.length) throw new SessionFileError('Файл пустой');
  if (file.length > MAX_SESSION_FILE_BYTES) throw new SessionFileError('Файл больше 5 МБ — это не файл сессии');
  if (!file.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
    throw new SessionFileError('Это не бинарный файл .session (ожидается SQLite от Telethon или Pyrogram)');
  }

  const SQL = await sql();
  const db = new SQL.Database(new Uint8Array(file));
  try {
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='sessions'");
    if (!tables.length) throw new SessionFileError('В файле нет таблицы sessions');

    const cols = new Set((db.exec('PRAGMA table_info(sessions)')[0]?.values ?? []).map((r) => String(r[1])));
    if (!cols.has('dc_id') || !cols.has('auth_key')) throw new SessionFileError('Неизвестный формат таблицы sessions');

    const res = db.exec('SELECT * FROM sessions WHERE auth_key IS NOT NULL LIMIT 1');
    if (!res.length || !res[0].values.length) throw new SessionFileError('В файле нет ключа авторизации — сессия не была авторизована');
    const row = Object.fromEntries(res[0].columns.map((c, i) => [c, res[0].values[0][i]]));

    const authKey = toBuffer(row.auth_key);
    if (!authKey || authKey.length !== 256) throw new SessionFileError('Ключ авторизации повреждён (ожидается 256 байт)');
    const dcId = Number(row.dc_id);
    if (!Number.isInteger(dcId) || dcId < 1 || dcId > 5) throw new SessionFileError(`Некорректный номер дата-центра: ${String(row.dc_id)}`);

    if (cols.has('server_address')) {
      // Telethon
      const serverAddress = String(row.server_address ?? '').trim() || PRODUCTION_DCS[dcId];
      const port = Number(row.port) || 443;
      return { format: 'telethon', dcId, serverAddress, port, authKey, userId: null, apiId: null };
    }

    // Pyrogram
    if (Number(row.test_mode ?? 0) === 1) throw new SessionFileError('Сессия тестовых серверов Telegram не подходит');
    if (Number(row.is_bot ?? 0) === 1) throw new SessionFileError('Это сессия бота — подарки может отправлять только пользовательский аккаунт');
    return {
      format: 'pyrogram',
      dcId,
      serverAddress: PRODUCTION_DCS[dcId],
      port: 443,
      authKey,
      userId: row.user_id !== undefined && row.user_id !== null ? String(row.user_id) : null,
      apiId: row.api_id !== undefined && row.api_id !== null ? Number(row.api_id) : null,
    };
  } finally {
    db.close();
  }
}

/** Собрать StringSession gramJS из разобранного файла. */
export async function toStringSession(parsed: ParsedSessionFile): Promise<string> {
  const session = new StringSession('');
  session.setDC(parsed.dcId, parsed.serverAddress, parsed.port);
  const key = new AuthKey();
  await key.setKey(parsed.authKey);
  session.authKey = key;
  const out = session.save();
  if (!out) throw new SessionFileError('Не удалось собрать сессию из файла');
  return out;
}
