// Ключ шифрования сессии подарочного аккаунта без SESSION_ENCRYPTION_KEY (после `pnpm --filter @fw/api build`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('без SESSION_ENCRYPTION_KEY ключ генерируется один раз и хранится в папке данных', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fw-key-'));
  const prev = { ...process.env };
  try {
    process.env.DATABASE_URL = `file:${join(dir, 'app.db')}`;
    process.env.DATA_DIR = dir; // ключ хранится в постоянной папке данных (Bothost: /app/data)
    delete process.env.SESSION_ENCRYPTION_KEY;
    for (const k of Object.keys(require.cache)) if (k.includes('/dist/')) delete require.cache[k];
    const { GiftAccountService } = require('../dist/gifts/gift-account.service.js');
    const { encryptAesGcm, decryptAesGcm } = require('../dist/common/crypto.js');
    const a = new GiftAccountService({}, { emit() {} }, {});
    const key = a.key;
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.equal(readFileSync(join(dir, '.session-key'), 'utf8'), key);
    assert.equal((statSync(join(dir, '.session-key')).mode & 0o777).toString(8), '600', 'файл ключа доступен только владельцу');
    const b = new GiftAccountService({}, { emit() {} }, {});
    assert.equal(b.key, key, 'после перезапуска — тот же ключ');
    assert.equal(decryptAesGcm(encryptAesGcm('secret-hash', key), b.key), 'secret-hash');
    assert.equal(a.configured, Boolean(process.env.TG_API_ID && process.env.TG_API_HASH));
  } finally {
    process.env = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
