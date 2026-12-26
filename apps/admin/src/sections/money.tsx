import { useEffect, useState } from 'react';
import { Badge, Btn, Card, Check, Input, Modal, NumberInput, Select, STATUS_TONE, Stat, Table, StatusBadge, ru } from '../ui';
import { del, dt, post, put } from '../api';
import { useAct, useGet, userLabel } from '../lib';
import { SettingsPage } from './content';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

const WD_STATUSES: [string, string][] = [['', 'Все'], ['PENDING', 'Ожидает'], ['PROCESSING', 'В обработке'], ['SENT', 'Отправлено'], ['RECEIVED', 'Получено'], ['REJECTED', 'Отклонено'], ['FAILED', 'Ошибка']];
const label = (s: string) => WD_STATUSES.find(([k]) => k === s)?.[1] ?? s;

// ================================================================ 5. Заявки на вывод

export function Withdrawals() {
  const [status, setStatus] = useState('');
  const [manual, setManual] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<X | null>(null);
  const path = `/admin/withdrawals?${new URLSearchParams({ ...(status && { status }), ...(manual && { manual: '1' }) })}`;
  const { data } = useGet<{ items: X[]; total: number; stats: X; rules: X }>(path);
  const { busy, run } = useAct();
  const inv = ['/admin/withdrawals', '/admin/gift'];

  const bulk = (action: 'approve' | 'cancel' | 'retry') => {
    const reason = action === 'cancel' ? window.prompt('Причина отклонения') : undefined;
    if (action === 'cancel' && !reason) return;
    void run(() => post('/admin/withdrawals/bulk', { ids: [...sel], action, reason }), 'Готово', inv).then(() => setSel(new Set()));
  };

  return (
    <div className="stack">
      {data && (
        <div className="grid-stats">
          <Stat label="В очереди" value={data.stats.pending} />
          <Stat label="На ручной проверке" value={data.stats.manual} />
          <Stat label="Отправлено сегодня" value={data.stats.sentToday} />
          <Stat label="Ошибок сегодня" value={data.stats.failedToday} />
          <Stat label="Очередь" value={data.stats.paused ? 'пауза' : data.rules.killSwitch ? 'kill-switch' : data.rules.autoEnabled ? 'авто' : 'выкл'} />
        </div>
      )}
      <Card
        title={`Заявки${data ? ` · ${data.total}` : ''}`}
        actions={
          sel.size > 0 && (
            <>
              <span className="muted">выбрано {sel.size}</span>
              <Btn disabled={busy} onClick={() => bulk('approve')}>Одобрить</Btn>
              <Btn disabled={busy} onClick={() => bulk('retry')}>Повторить</Btn>
              <Btn variant="danger" disabled={busy} onClick={() => bulk('cancel')}>Отклонить</Btn>
            </>
          )
        }
      >
        <div className="row">
          <div style={{ minWidth: 200 }}>
            <Select label="Статус" value={status} onChange={(e) => setStatus(e.target.value)} options={WD_STATUSES} />
          </div>
          <Check label="Только ручная проверка" checked={manual} onChange={setManual} />
        </div>
        <Table
          rows={data?.items}
          rowKey={(w) => w.id}
          selectable
          selected={sel}
          onSelect={setSel}
          onRow={setOpen}
          columns={[
            { key: 'd', title: 'Создана', render: (w) => dt(w.createdAt) },
            { key: 'u', title: 'Игрок', render: (w) => userLabel(w.user) },
            { key: 'p', title: 'Подарок', render: (w) => w.prize.name },
            { key: 'r', title: 'Риск', align: 'right', render: (w) => w.user.riskScore },
            { key: 's', title: 'Статус', render: (w) => <><Badge tone={STATUS_TONE[w.status]}>{label(w.status)}</Badge>{w.requiresManual && w.status === 'PENDING' && <> <Badge tone="gold">ручная</Badge></>}</> },
            { key: 'e', title: 'Ошибка', render: (w) => <span className="bad">{w.errorCode ?? ''}</span> },
            { key: 'a', title: 'Попыток', align: 'right', render: (w) => w.attempts },
          ]}
        />
      </Card>
      {data && <AutoRules rules={data.rules} />}
      <Modal open={Boolean(open)} title="Заявка на вывод" onClose={() => setOpen(null)} wide>
        {open && <WithdrawalDetail id={open.id} onDone={() => setOpen(null)} />}
      </Modal>
    </div>
  );
}

function WithdrawalDetail({ id, onDone }: { id: string; onDone(): void }) {
  const { data: w } = useGet<X>(`/admin/withdrawals/${id}`);
  const { busy, run } = useAct();
  const [reason, setReason] = useState('');
  const [stars, setStars] = useState<number | null>(null);
  if (!w) return <div className="skeleton" style={{ height: 200 }} />;
  const checks = JSON.parse(w.checksJson ?? '{}');
  const inv = ['/admin/withdrawals'];
  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label="Подарок" value={w.prize.name} sub={`giftId ${w.prize.telegramGiftId ?? '—'}`} />
        <Stat label="Игрок" value={userLabel(w.user)} sub={<span className="mono">{w.user.telegramId}</span>} />
        <Stat label="Статус" value={label(w.status)} sub={w.userMessage} />
        <Stat label="Риск при создании" value={checks.risk ?? '—'} sub={(checks.signals ?? []).join(', ')} />
      </div>
      <Card title="Авто-проверки">
        <Table rows={checks.checks ?? []} rowKey={(c: X) => c.name} columns={[{ key: 'n', title: 'Проверка', render: (c: X) => c.name }, { key: 'o', title: 'Итог', render: (c: X) => (c.ok ? <span className="ok">ок</span> : <span className="bad">нет</span>) }, { key: 'd', title: 'Детали', render: (c: X) => c.detail ?? '' }]} />
      </Card>
      <Card title="Попытки отправки">
        <Table rows={w.dispatches} rowKey={(d: X) => d.id} columns={[{ key: 'd', title: 'Время', render: (d: X) => dt(d.createdAt) }, { key: 's', title: 'Отправитель', render: (d: X) => d.sender }, { key: 'st', title: 'Статус', render: (d: X) => d.status }, { key: 'c', title: 'Stars', align: 'right', render: (d: X) => d.starsCost }, { key: 'e', title: 'Ошибка', render: (d: X) => d.errorMessage ?? '' }]} />
      </Card>
      <Card title="Действия">
        <div className="row">
          <Btn variant="gold" disabled={busy || !['PENDING', 'FAILED'].includes(w.status)} onClick={() => run(() => post(`/admin/withdrawals/${id}/send`), 'Отправка выполнена', inv)}>Отправить сейчас (юзербот)</Btn>
          <Btn disabled={busy || !['PENDING', 'FAILED'].includes(w.status)} onClick={() => run(() => post(`/admin/withdrawals/${id}/retry`), 'Возвращено в очередь', inv)}>Повторить</Btn>
        </div>
        <div className="grid-2" style={{ marginTop: 12 }}>
          <div>
            <NumberInput label="Отправлено вручную, Stars" value={stars} onChange={setStars} min={0} hint="Если подарок отправлен из клиента Telegram" />
            <Btn disabled={busy || !['PENDING', 'PROCESSING'].includes(w.status)} onClick={() => run(() => post(`/admin/withdrawals/${id}/mark-sent`, { starsCost: stars ?? 0 }), 'Отмечено как отправленное', inv).then(onDone)}>Отметить «Отправлено»</Btn>
          </div>
          <div>
            <Input label="Причина отклонения" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Btn variant="danger" disabled={busy || reason.length < 2} onClick={() => run(() => post(`/admin/withdrawals/${id}/cancel`, { reason }), 'Отклонено, подарок возвращён в копилку', inv).then(onDone)}>Отклонить и вернуть подарок</Btn>
          </div>
        </div>
      </Card>
    </div>
  );
}

export function AutoRules({ rules }: { rules: X }) {
  const [r, setR] = useState<X>(rules);
  const { busy, run } = useAct();
  useEffect(() => setR(rules), [rules]);
  const set = (k: string, v: unknown) => setR({ ...r, [k]: v });
  return (
    <Card title="Правила авто-режима и допуска к выводу">
      <div className="row">
        <Check label="Авто-отправка включена" checked={r.autoEnabled} onChange={(v) => set('autoEnabled', v)} />
        <Check label="Первый вывод — после покупки или N дней" checked={r.requirePurchaseForFirst} onChange={(v) => set('requirePurchaseForFirst', v)} />
        <Check label="Скрывать отправителя" checked={r.hideSender} onChange={(v) => set('hideSender', v)} />
      </div>
      <div className="grid-2">
        <Select label="Отправитель" value={r.senderMode} onChange={(e) => set('senderMode', e.target.value)} options={[['USERBOT', 'Юзербот (авто)'], ['MANUAL', 'Вручную (запасной)']]} />
        <NumberInput label="Ручная модерация дороже, Stars" value={r.manualAboveStars} onChange={(v) => set('manualAboveStars', v ?? 0)} min={0} />
        <NumberInput label="Выводов в сутки на игрока" value={r.dailyLimitPerUser} onChange={(v) => set('dailyLimitPerUser', v ?? 0)} min={0} />
        <NumberInput label="Отправок в сутки (всего)" value={r.dailyLimitGlobal} onChange={(v) => set('dailyLimitGlobal', v ?? 0)} min={0} />
        <NumberInput label="Отправок всего (лимит)" value={r.totalLimitGlobal} onChange={(v) => set('totalLimitGlobal', v ?? 0)} min={0} />
        <NumberInput label="Отправок в минуту" value={r.perMinuteLimit} onChange={(v) => set('perMinuteLimit', v ?? 1)} min={1} />
        <NumberInput label="Мин. возраст аккаунта, дней" value={r.minAccountAgeDays} onChange={(v) => set('minAccountAgeDays', v ?? 0)} min={0} />
        <NumberInput label="Мин. прокрутов" value={r.minSpins} onChange={(v) => set('minSpins', v ?? 0)} min={0} />
        <NumberInput label="Мин. активных дней" value={r.minActiveDays} onChange={(v) => set('minActiveDays', v ?? 0)} min={0} />
        <NumberInput label="Макс. риск-скор" value={r.maxRiskScore} onChange={(v) => set('maxRiskScore', v ?? 0)} min={0} />
        <NumberInput label="Без покупки — через N дней" value={r.firstWithoutPurchaseAfterDays} onChange={(v) => set('firstWithoutPurchaseAfterDays', v ?? 0)} min={0} />
        <NumberInput label="Пауза между отправками от, с" value={r.pauseMinSec} onChange={(v) => set('pauseMinSec', v ?? 3)} min={0} />
        <NumberInput label="Пауза до, с" value={r.pauseMaxSec} onChange={(v) => set('pauseMaxSec', v ?? 10)} min={0} />
        <NumberInput label="Макс. попыток" value={r.maxAttempts} onChange={(v) => set('maxAttempts', v ?? 1)} min={1} />
        <NumberInput label="Алерт при балансе ниже, Stars" value={r.lowStarsAlert} onChange={(v) => set('lowStarsAlert', v ?? 0)} min={0} />
        <Input label="Подпись к подарку" value={r.giftMessage} maxLength={120} onChange={(e) => set('giftMessage', e.target.value)} />
        <Input label="Кому написать для вывода (@username)" value={r.contactUsername ?? ''} maxLength={33} onChange={(e) => set('contactUsername', e.target.value.trim())} placeholder="@durovrelayeRR" hint="Показывается игроку при выигрыше и выводе. Тексты — в «Оформление и тексты»" />
      </div>
      <div className="row end">
        <Btn variant="gold" disabled={busy} onClick={() => { const { killSwitch: _k, ...rest } = r; void run(() => put('/admin/settings/withdrawal', rest), 'Правила сохранены', ['/admin/withdrawals', '/admin/gift']); }}>Сохранить правила</Btn>
      </div>
    </Card>
  );
}

// ================================================================ 6. Рефералы

export function Referrals() {
  const [status, setStatus] = useState('');
  const { data } = useGet<X>(`/admin/referrals${status ? `?status=${status}` : ''}`);
  const { busy, run } = useAct();
  return (
    <div className="stack">
      {data && (
        <div className="grid-stats">
          {['PENDING', 'QUALIFIED', 'REWARDED', 'REJECTED'].map((s) => (
            <Stat key={s} label={{ PENDING: 'В холде', QUALIFIED: 'Квалифицированы', REWARDED: 'Награда выдана', REJECTED: 'Отклонены' }[s]!} value={data.byStatus[s] ?? 0} />
          ))}
        </div>
      )}
      <Card title="Подозрительные цепочки (≥5 приглашений за сутки)">
        <Table rows={data?.suspicious} rowKey={(u: X) => u.id} empty="Не найдено" columns={[{ key: 'u', title: 'Пригласивший', render: (u: X) => userLabel(u) }, { key: 'c', title: 'За сутки', align: 'right', render: (u: X) => u.count }, { key: 'r', title: 'Риск', align: 'right', render: (u: X) => u.riskScore }]} />
      </Card>
      <Card title="Рефералы" actions={<Btn disabled={busy} onClick={() => run(() => post('/admin/referrals/process-holds'), 'Холд обработан', ['/admin/referrals'])}>Обработать холд</Btn>}>
        <div style={{ maxWidth: 240 }}>
          <Select label="Статус" value={status} onChange={(e) => setStatus(e.target.value)} options={[['', 'Все'], ['PENDING', 'В холде'], ['QUALIFIED', 'Квалифицированы'], ['REWARDED', 'Награда выдана'], ['REJECTED', 'Отклонены']]} />
        </div>
        <Table rows={data?.items} rowKey={(r: X) => r.id} columns={[{ key: 'd', title: 'Дата', render: (r: X) => dt(r.createdAt) }, { key: 'a', title: 'Пригласил', render: (r: X) => userLabel(r.referrer) }, { key: 'b', title: 'Друг', render: (r: X) => userLabel(r.referred) }, { key: 's', title: 'Прокруты', align: 'right', render: (r: X) => r.referred.totalSpins }, { key: 'k', title: 'Риск', align: 'right', render: (r: X) => r.referred.riskScore }, { key: 'st', title: 'Статус', render: (r: X) => <StatusBadge status={r.status} /> }, { key: 'w', title: 'Причина', render: (r: X) => r.rejectReason ?? '' }]} />
      </Card>
      <Card title="Топ недели">
        <Table rows={data?.top} rowKey={(t: X) => t.maskedName} columns={[{ key: 'n', title: 'Игрок', render: (t: X) => t.maskedName }, { key: 'c', title: 'Друзей', align: 'right', render: (t: X) => t.count }]} />
      </Card>
    </div>
  );
}

// ================================================================ 7. Платежи и Stars

export function Payments() {
  const [status, setStatus] = useState('');
  const { data } = useGet<X>(`/admin/payments${status ? `?status=${status}` : ''}`);
  const { busy, run } = useAct();
  const s = data?.summary;
  return (
    <div className="stack">
      {s && (
        <div className="grid-stats">
          <Stat label="Приход: день / неделя / месяц" value={`${s.day.income} / ${s.week.income} / ${s.month.income}`} />
          <Stat label="Расход на подарки (месяц)" value={s.month.giftsCost} sub={`${s.month.giftsSent} подарков`} />
          <Stat label="Маржа (месяц)" value={s.month.margin} />
          <Stat label="Всего маржа" value={s.all.margin} sub={`приход ${s.all.income}`} />
          <Stat label="Криптой (месяц), в звёздах" value={s.month.cryptoStars} sub={`${s.month.cryptoCount} платежей`} />
          <Stat label="Баланс подарочного аккаунта" value={`${data.giftAccountBalance} ★`} />
        </div>
      )}
      <Card title="Журнал платежей">
        <div style={{ maxWidth: 240 }}>
          <Select label="Статус" value={status} onChange={(e) => setStatus(e.target.value)} options={[['', 'Все'], ['PENDING', 'Ожидает'], ['PAID', 'Оплачен'], ['FAILED', 'Не прошёл']]} />
        </div>
        <Table
          rows={data?.items}
          rowKey={(p: X) => p.id}
          columns={[
            { key: 'd', title: 'Создан', render: (p: X) => dt(p.createdAt) },
            { key: 'u', title: 'Игрок', render: (p: X) => userLabel(p.user) },
            { key: 'pu', title: 'Назначение', render: (p: X) => p.package?.title ?? ru(p.purpose) },
            { key: 'w', title: 'Способ', render: (p: X) => (p.currency === 'USD' ? cryptoLabel(p) : 'Telegram Stars') },
            { key: 'a', title: 'Звёзд', align: 'right', render: (p: X) => p.amountStars },
            { key: 's', title: 'Статус', render: (p: X) => <StatusBadge status={p.status} /> },
            { key: 'c', title: 'Charge ID', render: (p: X) => <span className="mono">{p.telegramChargeId?.slice(0, 14) ?? ''}</span> },
          ]}
        />
      </Card>
      <CryptoWallets />
      <Packages />
    </div>
  );
}

const WALLETS: Record<string, { title: string; how: string }> = {
  cryptobot: { title: 'CryptoBot', how: '@CryptoBot → Crypto Pay → Create App → API Token' },
  xrocket: { title: 'xRocket', how: '@xRocket → Rocket Pay → ваше приложение → API-токен (новый Pay API)' },
  wallet: { title: 'Wallet (Walt)', how: 'Кабинет Wallet Pay → магазин → API key. Сначала сервис проверит вас как продавца' },
};

function cryptoLabel(p: X) {
  try {
    const m = JSON.parse(p.metaJson);
    return `${WALLETS[m.provider]?.title ?? m.provider} · ${m.usd} $`;
  } catch {
    return 'Крипта';
  }
}

/** Подключение криптокошельков: ключ проверяется у сервиса и хранится зашифрованным. */
function CryptoWallets() {
  const { data } = useGet<{ id: string; connected: boolean; name: string | null }[]>('/admin/crypto');
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const { busy, run } = useAct();
  if (!data) return null;
  return (
    <>
      <Card title="Криптокошельки для пополнения">
        <p className="muted">Вставьте ключ — способ сразу появится у игроков, вебхуки настраивать не нужно. По правилам Telegram цифровые товары в Mini App продаются только за Stars: бота с другой оплатой могут заблокировать.</p>
        <div className="grid-2">
          {data.map((w) => (
            <div key={w.id}>
              <div className="row"><b>{WALLETS[w.id].title}</b> {w.connected ? <Badge tone="ok">подключён · {w.name}</Badge> : <Badge>не подключён</Badge>}</div>
              <Input label={w.connected ? 'Заменить ключ' : 'Ключ API'} type="password" autoComplete="off" value={tokens[w.id] ?? ''} hint={WALLETS[w.id].how} onChange={(e) => setTokens({ ...tokens, [w.id]: e.target.value.trim() })} />
              <div className="row">
                <Btn variant="gold" disabled={busy || (tokens[w.id] ?? '').length < 10} onClick={() => run(() => put(`/admin/crypto/${w.id}`, { token: tokens[w.id] }), 'Кошелёк подключён', ['/admin/crypto']).then(() => setTokens((t) => ({ ...t, [w.id]: '' })))}>Проверить и сохранить</Btn>
                {w.connected && <Btn variant="danger" disabled={busy} onClick={() => run(() => del(`/admin/crypto/${w.id}`), 'Кошелёк отключён', ['/admin/crypto'])}>Отключить</Btn>}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <SettingsPage only={['crypto']} />
    </>
  );
}

const blankPkg = { title: '', spins: 1, bonusSpins: 0, coins: 0, priceStars: 10, badge: null, isPromo: false, enabled: true, sortOrder: 0, validFrom: null, validTo: null };

function Packages() {
  const { data } = useGet<X[]>('/admin/packages');
  const [edit, setEdit] = useState<X | null>(null);
  const { busy, run } = useAct();
  return (
    <Card title="Пакеты прокрутов и акционные наборы" actions={<Btn variant="gold" onClick={() => setEdit({ ...blankPkg })}>Добавить пакет</Btn>}>
      <Table rows={data} rowKey={(p: X) => p.id} onRow={setEdit} columns={[{ key: 't', title: 'Название', render: (p: X) => p.title }, { key: 's', title: 'Прокрутов', align: 'right', render: (p: X) => `${p.spins} + ${p.bonusSpins}` }, { key: 'c', title: 'Звёзд', align: 'right', render: (p: X) => p.coins }, { key: 'p', title: 'Цена ★', align: 'right', render: (p: X) => p.priceStars }, { key: 'n', title: 'Продаж', align: 'right', render: (p: X) => p._count?.payments ?? 0 }, { key: 'e', title: '', render: (p: X) => (p.enabled ? <Badge tone="ok">вкл</Badge> : <Badge>выкл</Badge>) }]} />
      <Modal open={Boolean(edit)} title={edit?.id ? 'Пакет' : 'Новый пакет'} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={(e) => { e.preventDefault(); const { _count: _c, createdAt: _a, updatedAt: _b, ...body } = edit; void run(() => post('/admin/packages', { ...body, validFrom: body.validFrom ? new Date(body.validFrom).toISOString() : null, validTo: body.validTo ? new Date(body.validTo).toISOString() : null }), 'Пакет сохранён', ['/admin/packages']).then(() => setEdit(null)); }}>
            <Input label="Название" value={edit.title} maxLength={32} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required />
            <div className="grid-2">
              <NumberInput label="Прокрутов" value={edit.spins} onChange={(v) => setEdit({ ...edit, spins: v ?? 0 })} min={0} />
              <NumberInput label="Бонусных" value={edit.bonusSpins} onChange={(v) => setEdit({ ...edit, bonusSpins: v ?? 0 })} min={0} />
              <NumberInput label="Звёзд в наборе" value={edit.coins} onChange={(v) => setEdit({ ...edit, coins: v ?? 0 })} min={0} />
              <NumberInput label="Цена, Stars" value={edit.priceStars} onChange={(v) => setEdit({ ...edit, priceStars: v ?? 1 })} min={1} />
              <Input label="Бейдж" value={edit.badge ?? ''} maxLength={16} onChange={(e) => setEdit({ ...edit, badge: e.target.value || null })} />
              <NumberInput label="Порядок" value={edit.sortOrder} onChange={(v) => setEdit({ ...edit, sortOrder: v ?? 0 })} />
              <Input label="Действует с" type="datetime-local" value={edit.validFrom?.slice(0, 16) ?? ''} onChange={(e) => setEdit({ ...edit, validFrom: e.target.value || null })} />
              <Input label="Действует до" type="datetime-local" value={edit.validTo?.slice(0, 16) ?? ''} onChange={(e) => setEdit({ ...edit, validTo: e.target.value || null })} />
            </div>
            <div className="row">
              <Check label="Акционный набор" checked={edit.isPromo} onChange={(v) => setEdit({ ...edit, isPromo: v })} />
              <Check label="Включён" checked={edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} />
            </div>
            <div className="row end">
              {edit.id && <Btn variant="danger" onClick={() => run(() => del(`/admin/packages/${edit.id}`), 'Пакет выключен', ['/admin/packages']).then(() => setEdit(null))}>Выключить</Btn>}
              <Btn variant="gold" type="submit" disabled={busy}>Сохранить</Btn>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  );
}
