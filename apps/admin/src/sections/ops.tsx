import { useEffect, useState } from 'react';
import type { GameSettings } from '@fw/shared';
import { Badge, Btn, Card, Check, Input, Modal, STATUS_TONE, Select, Stat, StatusBadge, Table, TextArea } from '../ui';
import { del, dt, get, post, put, type SessionImportResult, uploadSessionFile } from '../api';
import { toast, useAct, useGet, userLabel } from '../lib';
import { AutoRules } from './money';
import { SettingsSection } from './content';
import { Links } from './users';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

// ================================================================ 14. Логи и безопасность

export function Logs() {
  const [tab, setTab] = useState<'admin' | 'audit' | 'spins' | 'bans' | 'blacklist'>('audit');
  const [severity, setSeverity] = useState('');
  const admin = useGet<X[]>('/admin/logs/admin', tab === 'admin');
  const audit = useGet<X[]>(`/admin/logs/audit${severity ? `?severity=${severity}` : ''}`, tab === 'audit');
  const spins = useGet<X[]>('/admin/logs/spins', tab === 'spins');
  const bans = useGet<X[]>('/admin/logs/bans', tab === 'bans');
  return (
    <Card title="Журналы">
      <div className="row" role="tablist">
        {(['audit', 'admin', 'spins', 'bans', 'blacklist'] as const).map((t) => (
          <Btn key={t} role="tab" aria-selected={tab === t} variant={tab === t ? 'gold' : 'glass'} onClick={() => setTab(t)}>
            {{ audit: 'Срабатывания', admin: 'Действия админов', spins: 'Прокруты', bans: 'Баны', blacklist: 'Чёрный список' }[t]}
          </Btn>
        ))}
      </div>
      <div style={{ marginTop: 12 }}>
        {tab === 'audit' && (
          <>
            <div className="row">
              {['', 'INFO', 'WARN', 'CRITICAL'].map((s) => (
                <Btn key={s} variant={severity === s ? 'gold' : 'ghost'} onClick={() => setSeverity(s)}>{s || 'Все'}</Btn>
              ))}
            </div>
            <Table rows={audit.data} rowKey={(e: X) => e.id} columns={[{ key: 'd', title: 'Время', render: (e: X) => dt(e.createdAt) }, { key: 't', title: 'Событие', render: (e: X) => e.type }, { key: 's', title: 'Важность', render: (e: X) => <Badge tone={e.severity === 'CRITICAL' ? 'bad' : e.severity === 'WARN' ? 'gold' : 'muted'}>{e.severity}</Badge> }, { key: 'u', title: 'Игрок', render: (e: X) => userLabel(e.user) }, { key: 'x', title: 'Детали', render: (e: X) => <span className="mono">{(e.detailsJson ?? '').slice(0, 160)}</span> }]} />
          </>
        )}
        {tab === 'admin' && <Table rows={admin.data} rowKey={(e: X) => e.id} columns={[{ key: 'd', title: 'Время', render: (e: X) => dt(e.createdAt) }, { key: 'a', title: 'Админ', render: (e: X) => <span className="mono">{e.adminTelegramId}</span> }, { key: 'r', title: 'Роль', render: (e: X) => e.role }, { key: 'ac', title: 'Действие', render: (e: X) => e.action }, { key: 't', title: 'Объект', render: (e: X) => <span className="mono">{e.target ?? ''}</span> }, { key: 'ip', title: 'IP', render: (e: X) => e.ip ?? '' }]} />}
        {tab === 'spins' && <Table rows={spins.data} rowKey={(e: X) => e.id} columns={[{ key: 'd', title: 'Время', render: (e: X) => dt(e.createdAt) }, { key: 'u', title: 'Игрок', render: (e: X) => userLabel(e.user) }, { key: 'p', title: 'Приз', render: (e: X) => e.prize.name }, { key: 's', title: 'Источник', render: (e: X) => e.source }, { key: 'c', title: 'Шанс', align: 'right', render: (e: X) => `${e.chancePpm / 10000}%` }, { key: 'r', title: 'RNG', align: 'right', render: (e: X) => e.roll }, { key: 'sh', title: 'Тень', render: (e: X) => (e.shadow ? 'да' : '') }]} />}
        {tab === 'bans' && <Table rows={bans.data} rowKey={(e: X) => e.id} columns={[{ key: 'd', title: 'Время', render: (e: X) => dt(e.createdAt) }, { key: 'u', title: 'Игрок', render: (e: X) => userLabel(e.user) }, { key: 'k', title: 'Тип', render: (e: X) => e.kind }, { key: 'r', title: 'Причина', render: (e: X) => e.reason }, { key: 'b', title: 'Кем', render: (e: X) => e.createdBy }, { key: 'l', title: 'Снят', render: (e: X) => dt(e.liftedAt) }]} />}
        {tab === 'blacklist' && <Blacklist />}
      </div>
    </Card>
  );
}

function Blacklist() {
  const { data } = useGet<string[]>('/admin/security/blacklist');
  const [text, setText] = useState('');
  const { busy, run } = useAct();
  useEffect(() => data && setText(data.join('\n')), [data]);
  return (
    <>
      <TextArea label="IP, подсети /24 или префиксы (по одному в строке)" rows={10} value={text} onChange={(e) => setText(e.target.value)} hint="Например: 203.0.113.7, 198.51.100.0/24, 45.12. — сигнал «прокси / дата-центр» (+30 к риск-скору)" />
      <div className="row end">
        <Btn variant="gold" disabled={busy} onClick={() => run(() => post('/admin/security/blacklist', { items: text.split('\n').map((s) => s.trim()).filter(Boolean) }), 'Сохранено', ['/admin/security'])}>Сохранить</Btn>
      </div>
    </>
  );
}

// ================================================================ 15. Подарочный аккаунт

export function Gift() {
  // Баланс и статус подтягиваются сами каждые 20 секунд (сервер сверяет баланс с Telegram раз в минуту).
  const { data } = useGet<X>('/admin/gift', true, 20_000);
  const [catalog, setCatalog] = useState<X[] | null>(null);
  const prizes = useGet<X[]>('/admin/prizes').data;
  const { busy, run } = useAct();
  const [login, setLogin] = useState<GiftLogin | null>(null);
  const inv = ['/admin/gift'];

  const loadCatalog = async (force = false) => {
    const r = await run(() => get<X[]>(`/admin/gift/catalog${force ? '?force=1' : ''}`));
    if (r) setCatalog(r);
  };

  if (!data) return <div className="skeleton" style={{ height: 300 }} />;
  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label="Статус" value={<StatusBadge status={data.connected ? 'CONNECTED' : data.status} />} sub={data.lastError} />
        <Stat label="Аккаунт" value={data.username ? `@${data.username}` : '—'} sub={data.phone} />
        <Stat label="Баланс Stars" value={data.balanceAt ? data.starsBalance : '—'} sub={data.balanceAt ? `обновлён ${dt(data.balanceAt)}` : 'ещё не получен из Telegram'} />
        <Stat label="Очередь" value={data.queue.paused ? 'пауза' : data.rules.killSwitch ? 'остановлена' : 'работает'} sub={`ожидают ${data.queue.pending}, ручных ${data.queue.manual}`} />
        <Stat label="Отправлено сегодня" value={data.queue.sentToday} sub={`ошибок ${data.queue.failedToday}`} />
      </div>
      {!data.configured && <Card><p className="gold" style={{ margin: 0 }}>Подарочный аккаунт не подключён. Нажмите «Войти по коду» — понадобятся API ID и API hash с my.telegram.org и номер телефона аккаунта.</p></Card>}
      <Card title="Управление">
        <div className="row">
          <Btn variant="gold" disabled={busy} onClick={() => setLogin({ step: 'phone', apiId: data.credsSource === 'admin' && data.apiId ? String(data.apiId) : '', apiHash: '', phone: '', code: '', password: '', keepApi: data.credsSource !== null })}>{data.hasSession ? 'Переавторизовать по коду' : 'Войти по коду'}</Btn>
          <Btn disabled={busy || !data.hasSession} onClick={() => run(() => post('/admin/gift/reconnect'), 'Переподключение выполнено', inv)}>Переподключить</Btn>
          <Btn disabled={busy || !data.connected} onClick={() => run(() => post('/admin/gift/balance'), 'Баланс обновлён', inv)}>Обновить баланс</Btn>
          <Btn disabled={busy} onClick={() => run(() => post('/admin/gift/queue', { paused: !data.queue.paused }), data.queue.paused ? 'Очередь продолжена' : 'Очередь на паузе', inv)}>{data.queue.paused ? 'Продолжить очередь' : 'Пауза очереди'}</Btn>
          {data.rules.killSwitch ? (
            <Btn disabled={busy} onClick={() => run(() => post('/admin/gift/kill-switch', { on: false }, { confirm: 'Снять kill-switch и возобновить отправки' }), 'Отправки возобновлены', inv)}>Снять kill-switch</Btn>
          ) : (
            <Btn variant="danger" disabled={busy} onClick={() => run(() => post('/admin/gift/kill-switch', { on: true }), 'Все отправки остановлены', inv)}>Kill-switch: остановить всё</Btn>
          )}
          <Btn variant="danger" disabled={busy || !data.hasSession} onClick={() => run(() => post('/admin/gift/logout', { revoke: true }, { confirm: 'Отключить подарочный аккаунт и завершить сессию' }), 'Отключено', inv)}>Отключить</Btn>
        </div>
      </Card>

      <SessionFileCard disabled={busy || !data.configured} replacing={data.hasSession} />
      {data.configured && <p className="muted" style={{ margin: '-6px 4px 0', fontSize: 13 }}>API ID: <span className="mono">{data.apiId}</span> · {data.credsSource === 'env' ? 'из переменных окружения' : 'введён в админке'}</p>}

      <Card
        title="Каталог подарков Telegram и привязка призов"
        actions={
          <>
            <Btn disabled={busy || !data.connected} onClick={() => loadCatalog(true)}>Загрузить каталог</Btn>
            <Btn variant="gold" disabled={busy || !data.connected} onClick={() => run(async () => {
              const r: X = await post('/admin/gift/import-images');
              const failed = r.result.filter((x: X) => !x.ok);
              if (failed.length) toast(`Обновлено ${r.updated}. Не удалось: ${failed.map((x: X) => `${x.prize} (${x.error})`).join('; ')}`, true);
              else toast(`Фото подарков обновлены: ${r.updated}`);
            }, undefined, ['/admin/prizes', '/admin/gift'])}>
              Импортировать фото подарков
            </Btn>
          </>
        }
      >
        {!catalog && <p className="muted">Нажмите «Загрузить каталог» (payments.getStarGifts). Кнопка «Импортировать фото подарков» скачивает настоящие картинки подарков из каталога Telegram и ставит их призам с привязанным Gift ID.</p>}
        {catalog && (
          <Table
            rows={catalog}
            rowKey={(g: X) => g.id}
            columns={[
              { key: 'e', title: '', render: (g: X) => g.emoji ?? '' },
              { key: 'i', title: 'Gift ID', render: (g: X) => <span className="mono">{g.id}</span> },
              { key: 's', title: 'Цена ★', align: 'right', render: (g: X) => g.stars },
              { key: 'l', title: 'Лимит', render: (g: X) => (g.limited ? `${g.remains ?? '?'} / ${g.total ?? '?'}` : 'нет') },
              { key: 'so', title: '', render: (g: X) => (g.soldOut ? <Badge tone="bad">распродан</Badge> : '') },
              { key: 'm', title: 'Приз', render: (g: X) => g.mappedTo.join(', ') },
              {
                key: 'x',
                title: 'Привязать к',
                render: (g: X) => (
                  <select aria-label={`Привязать подарок ${g.id}`} defaultValue="" onChange={(e) => { const id = e.target.value; if (id) void run(() => put(`/admin/gift/prize-map/${id}`, { telegramGiftId: g.id, starCost: g.stars }), 'Привязано', ['/admin/prizes']).then(() => loadCatalog()); }}>
                    <option value="">—</option>
                    {(prizes ?? []).filter((p: X) => p.type === 'REAL' || p.type === 'NFT').map((p: X) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                ),
              },
            ]}
          />
        )}
      </Card>

      <AutoRules rules={data.rules} />

      <Card title="Лог отправок">
        <Table rows={data.dispatches} rowKey={(d: X) => d.id} columns={[{ key: 'd', title: 'Время', render: (d: X) => dt(d.createdAt) }, { key: 'p', title: 'Подарок', render: (d: X) => d.withdrawal.prize.name }, { key: 'u', title: 'Получатель', render: (d: X) => userLabel(d.withdrawal.user) }, { key: 's', title: 'Статус', render: (d: X) => <Badge tone={d.status === 'SENT' ? 'ok' : d.status === 'FAILED' || d.status === 'UNKNOWN' ? 'bad' : 'ice'}>{d.status}</Badge> }, { key: 'c', title: 'Stars', align: 'right', render: (d: X) => d.starsCost }, { key: 'e', title: 'Ошибка', render: (d: X) => d.errorCode ?? '' }]} />
      </Card>

      <Modal open={Boolean(login)} title="Вход в подарочный аккаунт" onClose={() => { if (login?.step !== 'phone') void post('/admin/gift/login/cancel').catch(() => undefined); setLogin(null); }}>
        {login && <GiftLoginForm login={login} setLogin={setLogin} credsSource={data.credsSource} />}
      </Modal>
    </div>
  );
}

interface GiftLogin {
  step: 'phone' | 'code' | 'password';
  apiId: string;
  apiHash: string;
  phone: string;
  code: string;
  password: string;
  /** API ID / hash уже есть (env или прошлый вход) — поля можно не заполнять. */
  keepApi: boolean;
}

/**
 * Вход по коду: API ID + API hash (my.telegram.org) + номер → код из Telegram → (пароль 2FA).
 * Пароль можно ввести сразу на первом шаге — тогда после кода вход завершится сам.
 */
function GiftLoginForm({ login, setLogin, credsSource }: { login: GiftLogin; setLogin(v: GiftLogin | null): void; credsSource: 'env' | 'admin' | null }) {
  const { busy, run } = useAct();
  const inv = ['/admin/gift'];
  const [changeApi, setChangeApi] = useState(!login.keepApi);
  const apiOk = !changeApi || (/^\d{3,12}$/.test(login.apiId) && /^[0-9a-f]{32}$/i.test(login.apiHash.trim()));
  const phoneOk = /^\+?\d{8,15}$/.test(login.phone.replace(/[\s()-]/g, ''));
  const set = (patch: Partial<GiftLogin>) => setLogin({ ...login, ...patch });

  const submit = async () => {
    if (login.step === 'phone') {
      const body = { phone: login.phone, ...(changeApi ? { apiId: Number(login.apiId), apiHash: login.apiHash.trim() } : {}) };
      const r = await run(() => post('/admin/gift/login/start', body, { confirm: `Отправить код входа на ${login.phone}` }));
      if (r) set({ step: 'code' });
    } else if (login.step === 'code') {
      const r: X = await run(() => post('/admin/gift/login/code', { code: login.code, ...(login.password ? { password: login.password } : {}) }), undefined, inv);
      if (r?.needPassword) set({ step: 'password' });
      else if (r) {
        toast('Подарочный аккаунт подключён');
        setLogin(null);
      }
    } else {
      const r = await run(() => post('/admin/gift/login/password', { password: login.password }), 'Подарочный аккаунт подключён', inv);
      if (r) setLogin(null);
    }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <ol className="steps" aria-label="Шаги входа">
        <li aria-current={login.step === 'phone' ? 'step' : undefined}>Данные</li>
        <li aria-current={login.step === 'code' ? 'step' : undefined}>Код</li>
        <li aria-current={login.step === 'password' ? 'step' : undefined}>Пароль</li>
      </ol>
      {login.step === 'phone' && (
        <>
          {login.keepApi && (
            <Check label={`Ввести другие API ID и hash (сейчас: ${credsSource === 'env' ? 'из окружения' : 'сохранённые'})`} checked={changeApi} onChange={setChangeApi} />
          )}
          {changeApi && (
            <div className="grid-2">
              <Input label="API ID" inputMode="numeric" autoComplete="off" value={login.apiId} onChange={(e) => set({ apiId: e.target.value.replace(/\D/g, '') })} placeholder="12345678" required />
              <Input label="API hash" autoComplete="off" spellCheck={false} value={login.apiHash} onChange={(e) => set({ apiHash: e.target.value.trim() })} placeholder="0123456789abcdef0123456789abcdef" required hint="32 символа" />
            </div>
          )}
          {changeApi && (
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
              Где взять: <a href="https://my.telegram.org/apps" target="_blank" rel="noopener noreferrer">my.telegram.org</a> → войдите номером подарочного аккаунта → API development tools → создайте приложение → скопируйте <b>App api_id</b> и <b>App api_hash</b>.
            </p>
          )}
          <Input label="Номер телефона" type="tel" autoComplete="off" value={login.phone} onChange={(e) => set({ phone: e.target.value.replace(/[^\d+\s()-]/g, '') })} placeholder="+79991234567" required />
          <Input label="Пароль двухэтапной аутентификации (если есть)" type="password" autoComplete="new-password" value={login.password} onChange={(e) => set({ password: e.target.value })} hint="Можно оставить пустым — если Telegram попросит, введёте после кода" />
        </>
      )}
      {login.step === 'code' && (
        <>
          <p style={{ marginTop: 0 }}>Telegram прислал код на <b>{login.phone}</b> — обычно в приложение Telegram (чат «Telegram»), иначе по SMS.</p>
          <Input label="Код из Telegram" inputMode="numeric" autoComplete="one-time-code" autoFocus value={login.code} onChange={(e) => set({ code: e.target.value.replace(/\D/g, '').slice(0, 8) })} placeholder="12345" required />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ step: 'phone', code: '' })}>← Изменить номер или отправить код заново</button>
        </>
      )}
      {login.step === 'password' && (
        <>
          <p style={{ marginTop: 0 }}>На аккаунте включена двухэтапная аутентификация.</p>
          <Input label="Пароль двухэтапной аутентификации" type="password" autoComplete="off" autoFocus value={login.password} onChange={(e) => set({ password: e.target.value })} required />
        </>
      )}
      <p className="muted" style={{ fontSize: 12 }}>Сессия и API hash хранятся на сервере в зашифрованном виде (AES-256-GCM) и не попадают в логи. Пароль не сохраняется.</p>
      <div className="row end">
        <Btn onClick={() => { if (login.step !== 'phone') void post('/admin/gift/login/cancel').catch(() => undefined); setLogin(null); }}>Отмена</Btn>
        <Btn variant="gold" type="submit" disabled={busy || (login.step === 'phone' ? !apiOk || !phoneOk : login.step === 'code' ? login.code.length < 4 : !login.password)}>
          {busy ? 'Подождите…' : login.step === 'phone' ? 'Получить код' : login.step === 'code' ? 'Войти' : 'Подтвердить'}
        </Btn>
      </div>
    </form>
  );
}

/** Подключение юзербота одним бинарным файлом .session (Telethon / Pyrogram). */
function SessionFileCard({ disabled, replacing }: { disabled: boolean; replacing: boolean }) {
  const { busy, run } = useAct();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<SessionImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError('Выберите файл .session');
      return;
    }
    if (!/\.session$/i.test(file.name)) {
      setError('Нужен файл с расширением .session');
      return;
    }
    const r = await run(() => uploadSessionFile(file), 'Подарочный аккаунт подключён', ['/admin/gift']);
    if (r) {
      setResult(r);
      setFile(null);
      (e.target as HTMLFormElement).reset();
    }
  };

  return (
    <Card title="Подключить файлом .session">
      <p className="muted" style={{ marginTop: 0 }}>
        Бинарный файл сессии Telethon или Pyrogram. Ключ авторизации переносится в зашифрованное хранилище (AES-256-GCM), сам файл не сохраняется. Перед заменой сессия проверяется входом в аккаунт.
      </p>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="session-file">Файл .session</label>
          <input
            id="session-file"
            type="file"
            accept=".session,application/octet-stream,application/x-sqlite3"
            aria-describedby={error ? 'session-file-err' : 'session-file-hint'}
            aria-invalid={Boolean(error)}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setError(null);
              setResult(null);
            }}
          />
          <small id="session-file-hint">
            Остановите программу, которая использует этот файл: одна сессия в двух местах приводит к AUTH_KEY_DUPLICATED и выходу из аккаунта.
          </small>
          {error && (
            <small id="session-file-err" className="bad" role="alert">
              {error}
            </small>
          )}
        </div>
        <div className="row">
          <Btn variant="gold" type="submit" disabled={disabled || busy}>
            {busy ? 'Проверяем сессию…' : replacing ? 'Заменить сессию файлом' : 'Подключить'}
          </Btn>
          {file && <span className="muted mono">{file.name} · {(file.size / 1024).toFixed(0)} КБ</span>}
        </div>
      </form>
      <div aria-live="polite">
        {result && (
          <p className="ok">
            Подключён: {result.name || 'аккаунт'} {result.username ? `@${result.username}` : ''} (<span className="mono">{result.userId}</span>), формат {result.format === 'telethon' ? 'Telethon' : 'Pyrogram'}.
            {result.apiIdMismatch && <span className="gold"> Сессия создана с другим api_id — если появятся ошибки, авторизуйтесь по телефону с TG_API_ID этого сервера.</span>}
          </p>
        )}
      </div>
    </Card>
  );
}

// ================================================================ 17. Система

export function System() {
  const { data } = useGet<X>('/admin/system');
  const { busy, run } = useAct();
  const [msg, setMsg] = useState('');
  if (!data) return <div className="skeleton" style={{ height: 200 }} />;
  const exp = async (what: string) => {
    const r = await run(() => get<X>(`/admin/system/export/${what}`));
    if (!r) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }));
    a.download = `${what}.json`;
    a.click();
  };
  const ok = (v: boolean) => (v ? <Badge tone="ok">ок</Badge> : <Badge tone="bad">нет</Badge>);
  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label="Аптайм" value={`${Math.floor(data.uptimeSec / 3600)} ч ${Math.floor((data.uptimeSec % 3600) / 60)} мин`} sub={data.node} />
        <Stat label="Память" value={`${data.memoryMb} МБ`} />
        <Stat label="База данных" value={ok(data.database.ok)} sub={data.database.provider} />
        <Stat label="Кеш / очереди" value={data.kv === 'redis' ? 'Redis' : 'in-memory'} />
        <Stat label="Бот" value={ok(data.bot.ready && data.bot.updates !== 'off' && !data.bot.error)} sub={data.bot.error ?? [data.bot.username ? `@${data.bot.username}` : '', data.bot.updates].filter(Boolean).join(' · ')} />
        <Stat label="Юзербот" value={ok(data.giftAccount.connected)} sub={data.giftAccount.configured ? 'настроен' : 'не настроен'} />
        <Stat label="S3" value={ok(data.features.s3)} />
        <Stat label="Turnstile" value={ok(data.features.turnstile)} />
      </div>
      <div className="grid-2">
        <Card title="Очереди">
          <Table rows={[{ k: 'Подарки: ожидают', v: data.giftQueue.pending }, { k: 'Подарки: ручная проверка', v: data.giftQueue.manual }, { k: 'Подарки: в обработке', v: data.giftQueue.processing }, { k: 'Подарки: пауза', v: data.giftQueue.paused ? 'да' : 'нет' }, { k: 'Рассылки в работе', v: data.broadcasts }]} rowKey={(r) => r.k} columns={[{ key: 'k', title: 'Очередь', render: (r) => r.k }, { key: 'v', title: 'Значение', align: 'right', render: (r) => r.v }]} />
        </Card>
        <Card title="Бэкапы БД" actions={<Btn variant="gold" disabled={busy} onClick={() => run(() => post('/admin/system/backup'), 'Бэкап создан', ['/admin/system'])}>Сделать бэкап</Btn>}>
          <p className="muted">Последний: {data.lastBackup ? `${dt(data.lastBackup.at)}, ${(data.lastBackup.size / 1024).toFixed(0)} КБ, ${data.lastBackup.uploaded ? 'в S3' : 'только локально'}` : 'ещё не было'}</p>
          <Table rows={data.backups.s3.length ? data.backups.s3 : data.backups.local} rowKey={(b: X) => b.key ?? b.name} empty="Бэкапов нет" columns={[{ key: 'n', title: 'Файл', render: (b: X) => <span className="mono">{b.key ?? b.name}</span> }, { key: 's', title: 'Размер', align: 'right', render: (b: X) => `${(b.size / 1024).toFixed(0)} КБ` }]} />
        </Card>
      </div>
      <Card title="Технические работы">
        <Input label="Текст для игроков" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Идут технические работы…" />
        <div className="row">
          <Btn variant="danger" disabled={busy} onClick={() => run(() => post('/admin/system/maintenance', { enabled: true, ...(msg && { message: msg }) }), 'Техработы включены')}>Включить</Btn>
          <Btn disabled={busy} onClick={() => run(() => post('/admin/system/maintenance', { enabled: false }), 'Техработы выключены')}>Выключить</Btn>
        </div>
      </Card>
      <Admins />
      <Card title="Экспорт данных (JSON, без секретов)">
        <div className="row">
          {[['payments', 'Платежи'], ['withdrawals', 'Выводы'], ['spins', 'Прокруты'], ['prizes', 'Призы'], ['settings', 'Настройки']].map(([k, t]) => (
            <Btn key={k} disabled={busy} onClick={() => exp(k)}>{t}</Btn>
          ))}
        </div>
      </Card>
    </div>
  );
}

/** Белый список администраторов: вход без пароля разрешён только этим Telegram ID. */
function Admins() {
  const { data } = useGet<X[]>('/admin/admins');
  const { busy, run } = useAct();
  const [id, setId] = useState('');
  const [role, setRole] = useState('ADMIN');
  const [name, setName] = useState('');
  const inv = ['/admin/admins'];
  const ROLES: [string, string][] = [['OWNER', 'Владелец'], ['ADMIN', 'Админ'], ['MODERATOR', 'Модератор'], ['ANALYST', 'Аналитик']];
  return (
    <Card title="Белый список администраторов">
      <p className="muted" style={{ marginTop: 0 }}>Вход в админку — без пароля, но только с этих аккаунтов Telegram. Записи из ADMIN_IDS отмечены как «из env»: их нельзя удалить, только отключить.</p>
      <Table
        rows={data}
        rowKey={(a: X) => a.telegramId}
        empty="Список пуст"
        columns={[
          { key: 'i', title: 'Telegram ID', render: (a: X) => <span className="mono">{a.telegramId}</span> },
          { key: 'n', title: 'Имя', render: (a: X) => a.name ?? '—' },
          { key: 'r', title: 'Роль', render: (a: X) => ROLES.find(([v]) => v === a.role)?.[1] ?? a.role },
          { key: 'e', title: 'Доступ', render: (a: X) => (a.enabled ? <Badge tone="ok">активен</Badge> : <Badge tone="bad">отключён</Badge>) },
          { key: 's', title: 'Источник', render: (a: X) => (a.addedBy === 'env' ? <Badge tone="muted">из env</Badge> : 'из админки') },
          { key: 'l', title: 'Вход', render: (a: X) => dt(a.lastLoginAt) },
          {
            key: 'a',
            title: '',
            render: (a: X) => (
              <span className="row" style={{ flexWrap: 'nowrap' }}>
                <Btn className="btn-sm" disabled={busy} onClick={() => run(() => post('/admin/admins', { telegramId: a.telegramId, role: a.role, enabled: !a.enabled, name: a.name ?? undefined }, { confirm: `${a.enabled ? 'Отключить' : 'Включить'} доступ ${a.telegramId}` }), 'Сохранено', inv)}>
                  {a.enabled ? 'Отключить' : 'Включить'}
                </Btn>
                <Btn className="btn-sm" variant="danger" disabled={busy} onClick={() => run(() => del(`/admin/admins/${a.telegramId}`, { confirm: `Убрать ${a.telegramId} из белого списка` }), 'Удалён', inv)}>Убрать</Btn>
              </span>
            ),
          },
        ]}
      />
      <div className="grid-2" style={{ marginTop: 12 }}>
        <Input label="Telegram ID" inputMode="numeric" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ''))} hint="Узнать можно у @userinfobot" />
        <Input label="Имя (для себя)" value={name} onChange={(e) => setName(e.target.value)} />
        <Select label="Роль" value={role} onChange={(e) => setRole(e.target.value)} options={ROLES} />
      </div>
      <div className="row end">
        <Btn variant="gold" disabled={busy || id.length < 3} onClick={() => run(() => post('/admin/admins', { telegramId: id, role, enabled: true, ...(name && { name }) }, { confirm: `Дать доступ в админку ${id} (${ROLES.find(([v]) => v === role)?.[1]})` }), 'Администратор добавлен', inv).then(() => { setId(''); setName(''); })}>
          Добавить
        </Btn>
      </div>
    </Card>
  );
}

// ================================================================ 18. Капча и антифарм

export function Risk() {
  const queue = useGet<X[]>('/admin/risk/queue');
  const devices = useGet<X[]>('/admin/risk/devices');
  const history = useGet<X[]>('/admin/risk/captcha-history');
  const settings = useGet<GameSettings>('/admin/settings').data;
  const { busy, run } = useAct();
  const [links, setLinks] = useState<string | null>(null);
  const linkData = useGet<X>(`/admin/risk/links/${links}`, Boolean(links));
  const decide = (userId: string, action: string) => {
    const reason = action === 'APPROVE' ? '' : window.prompt('Причина') ?? '';
    if (action !== 'APPROVE' && !reason) return;
    void run(() => post(`/admin/risk/${userId}/decide`, { action, reason }), 'Решение сохранено', ['/admin/risk']);
  };
  return (
    <div className="stack">
      <Card title="Очередь подозрительных">
        <Table
          rows={queue.data}
          rowKey={(u: X) => u.id}
          empty="Очередь пуста"
          columns={[
            { key: 'u', title: 'Игрок', render: (u: X) => <button type="button" className="btn btn-ghost" onClick={() => setLinks(u.id)}>{userLabel(u)}</button> },
            { key: 'r', title: 'Риск', align: 'right', render: (u: X) => <b className={u.riskScore >= 70 ? 'bad' : 'gold'}>{u.riskScore}</b> },
            { key: 's', title: 'Статус', render: (u: X) => <StatusBadge status={u.status} /> },
            { key: 'sg', title: 'Сигналы', render: (u: X) => u.riskEvents.flatMap((e: X) => JSON.parse(e.signalsJson).map((s: X) => s.name)).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i).join(', ') },
            { key: 'x', title: '', render: (u: X) => <div className="row"><Btn disabled={busy} onClick={() => decide(u.id, 'APPROVE')}>Одобрить</Btn><Btn disabled={busy} onClick={() => decide(u.id, 'SHADOW_BAN')}>Теневой бан</Btn><Btn variant="danger" disabled={busy} onClick={() => decide(u.id, 'BAN')}>Бан</Btn></div> },
          ]}
        />
      </Card>
      <Card title="Карта связей: устройства с несколькими аккаунтами">
        <Table rows={devices.data} rowKey={(d: X) => d.hash} empty="Общих устройств нет" columns={[{ key: 'h', title: 'Отпечаток', render: (d: X) => <span className="mono">{d.hash.slice(0, 14)}</span> }, { key: 'c', title: 'Аккаунтов', align: 'right', render: (d: X) => d.count }, { key: 'u', title: 'Аккаунты', render: (d: X) => d.users.map((u: X) => `${userLabel(u)} (${u.riskScore})`).join(', ') }]} />
      </Card>
      {settings && (
        <div className="grid-2">
          <SettingsSection section="captcha" value={settings.captcha} title="Капча: тип и сложность" />
          <SettingsSection section="risk" value={settings.risk} title="Пороги риск-скора и автобан" />
        </div>
      )}
      <Card title="История капч">
        <Table rows={history.data} rowKey={(a: X) => a.id} columns={[{ key: 'd', title: 'Время', render: (a: X) => dt(a.createdAt) }, { key: 'u', title: 'Игрок', render: (a: X) => userLabel(a.user) }, { key: 'k', title: 'Тип', render: (a: X) => a.captcha.kind }, { key: 't', title: 'Причина', render: (a: X) => a.captcha.trigger }, { key: 'c', title: 'Канал', render: (a: X) => a.captcha.channel }, { key: 's', title: 'Итог', render: (a: X) => (a.success ? <span className="ok">пройдена</span> : <span className="bad">{a.reason}</span>) }, { key: 'e', title: 'Время решения', align: 'right', render: (a: X) => `${(a.elapsedMs / 1000).toFixed(1)} с` }]} />
      </Card>
      <Modal open={Boolean(links)} title="Связи аккаунта" onClose={() => setLinks(null)} wide>
        {linkData.data ? <Links data={linkData.data} /> : <div className="skeleton" style={{ height: 120 }} />}
      </Modal>
    </div>
  );
}
