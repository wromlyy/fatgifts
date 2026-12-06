import { useState } from 'react';
import { Badge, Btn, Card, Check, Input, Modal, NumberInput, Select, STATUS_TONE, Stat, Table, TextArea, StatusBadge, ru } from '../ui';
import { download, dt, post } from '../api';
import { toast, useAct, useGet, userLabel } from '../lib';

/* eslint-disable @typescript-eslint/no-explicit-any */
type U = any;

export function Users() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [payer, setPayer] = useState(false);
  const [riskMin, setRiskMin] = useState<number | null>(null);
  const [activeDays, setActiveDays] = useState<number | null>(null);
  const [sort, setSort] = useState('createdAt');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [grant, setGrant] = useState(false);

  const params = new URLSearchParams({ page: String(page), sort, ...(q && { q }), ...(status && { status }), ...(payer && { payer: '1' }), ...(riskMin !== null && { riskMin: String(riskMin) }), ...(activeDays !== null && { activeDays: String(activeDays) }) });
  const { data } = useGet<{ items: U[]; total: number; size: number }>(`/admin/users?${params}`);

  return (
    <>
      <Card
        title={`Пользователи${data ? ` · ${data.total}` : ''}`}
        actions={
            <>
              <Btn variant="gold" onClick={() => setGrant(true)}>Начислить баланс</Btn>
              <Btn onClick={() => download(`/admin/users/export.csv?${params}`, 'users.csv').catch((e) => toast(e.message, true))}>Экспорт CSV</Btn>
            </>
          }
      >
        <div className="grid-2">
          <Input label="Поиск: ID, @username, имя" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <Select label="Статус" value={status} onChange={(e) => setStatus(e.target.value)} options={[['', 'Все'], ['ACTIVE', 'Активные'], ['SUSPICIOUS', 'Подозрительные'], ['RESTRICTED', 'Ограниченные'], ['BANNED', 'Забаненные']]} />
          <NumberInput label="Риск-скор от" value={riskMin} onChange={setRiskMin} min={0} />
          <NumberInput label="Активны за N дней" value={activeDays} onChange={setActiveDays} min={1} />
          <Select label="Сортировка" value={sort} onChange={(e) => setSort(e.target.value)} options={[['createdAt', 'Дата регистрации'], ['lastSeenAt', 'Активность'], ['riskScore', 'Риск'], ['totalSpins', 'Прокруты'], ['starsSpent', 'Stars'], ['coins', 'Звёзды']]} />
          <Check label="Только платящие" checked={payer} onChange={setPayer} />
        </div>
        <Table
          rows={data?.items}
          rowKey={(u) => u.id}
          onRow={(u) => setOpen(u.id)}
          columns={[
            { key: 'u', title: 'Пользователь', render: (u) => <><b>{u.firstName ?? '—'}</b> <span className="muted">{userLabel(u)}</span></> },
            { key: 'id', title: 'Telegram ID', render: (u) => <span className="mono">{u.telegramId}</span> },
            { key: 'c', title: 'Создан', render: (u) => dt(u.createdAt) },
            { key: 'sp', title: 'Прокруты', align: 'right', render: (u) => u.totalSpins },
            { key: 'st', title: 'Stars', align: 'right', render: (u) => u.starsSpent },
            { key: 'co', title: 'Звёзды', align: 'right', render: (u) => u.coins },
            { key: 'r', title: 'Риск', align: 'right', render: (u) => <span className={u.riskScore >= 55 ? 'bad' : u.riskScore >= 40 ? 'gold' : ''}>{u.riskScore}</span> },
            { key: 's', title: 'Статус', render: (u) => <Badge tone={STATUS_TONE[u.status]}>{u.status}{u.shadowBanned ? ' · тень' : ''}</Badge> },
          ]}
        />
        {data && data.total > data.size && (
          <div className="row end">
            <Btn disabled={page <= 1} onClick={() => setPage(page - 1)}>Назад</Btn>
            <span className="muted">стр. {page} из {Math.ceil(data.total / data.size)}</span>
            <Btn disabled={page * data.size >= data.total} onClick={() => setPage(page + 1)}>Вперёд</Btn>
          </div>
        )}
      </Card>
      <Modal open={Boolean(open)} title="Профиль пользователя" onClose={() => setOpen(null)} wide>
        {open && <UserDetail id={open} />}
      </Modal>
      <GrantModal open={grant} onClose={() => setGrant(false)} selected={sel} filter={Object.fromEntries(params)} total={data?.total ?? 0} />
    </>
  );
}

/** Начисление или списание звёзд и прокрутов: выбранным, по текущему фильтру или всем. */
function GrantModal({ open, onClose, selected, filter, total }: { open: boolean; onClose(): void; selected: Set<string>; filter: Record<string, string>; total: number }) {
  const { busy, run } = useAct();
  const [target, setTarget] = useState<'SELECTED' | 'FILTER' | 'ALL'>(selected.size ? 'SELECTED' : 'ALL');
  const [coins, setCoins] = useState<number | null>(10);
  const [spins, setSpins] = useState<number | null>(0);
  const [caps, setCaps] = useState<number | null>(0);
  const [premium, setPremium] = useState<number | null>(0);
  const [colId, setColId] = useState('caps');
  const cols = useGet<{ id: string; name: string }[]>('/admin/collectibles').data ?? [];
  const [reason, setReason] = useState('');
  const who = target === 'SELECTED' ? `выбранным игрокам: ${selected.size}` : target === 'FILTER' ? `по текущему фильтру: ${total}` : 'всем игрокам';
  const send = () =>
    run(
      () => post<{ updated: number }>('/admin/users/grant', { target, ids: [...selected], filter: target === 'FILTER' ? filter : {}, coins: coins ?? 0, spins: spins ?? 0, premium: premium ?? 0, caps: caps ?? 0, collectibleId: colId, reason: reason || 'начисление из админки' }, { confirm: `Начислить: обычные крутки ${spins ?? 0}, премиум-крутки ${premium ?? 0}, звёзды ${coins ?? 0}, ${cols.find((c) => c.id === colId)?.name ?? 'коллекция'} ${caps ?? 0} — ${who}` }),
      'Начислено',
      ['/admin/users'],
    ).then((r) => {
      if (r) {
        toast(`Изменено игроков: ${r.updated}`);
        onClose();
      }
    });
  return (
    <Modal open={open} title="Начисление баланса" onClose={onClose}>
      <div className="row" role="group" aria-label="Кому начислить" style={{ marginBottom: 12 }}>
        {([['SELECTED', `Выбранным (${selected.size})`], ['FILTER', `По фильтру (${total})`], ['ALL', 'Всем']] as const).map(([v, t]) => (
          <Btn key={v} variant={target === v ? 'gold' : 'glass'} disabled={v === 'SELECTED' && selected.size === 0} onClick={() => setTarget(v)}>{t}</Btn>
        ))}
      </div>
      <div className="grid-2">
        <NumberInput label="Звёзды (±)" value={coins} onChange={setCoins} />
        <NumberInput label="Обычные крутки (±)" value={spins} onChange={setSpins} />
        <NumberInput label="Премиум-крутки (±)" value={premium} onChange={setPremium} hint="как купленные за Stars — шанс ×N" />
        <Select label="Коллекция" value={colId} onChange={(e) => setColId(e.target.value)} options={(cols.length ? cols : [{ id: 'caps', name: 'Кепки' }]).map((c) => [c.id, c.name] as [string, string])} />
        <NumberInput label="Сколько (±)" value={caps} onChange={setCaps} />
      </div>
      <Input label="Причина (в журнал)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="компенсация, акция…" />
      <p className="muted" style={{ fontSize: 13 }}>Списание не уводит баланс в минус: у кого не хватает — пропустим. Операция попадёт в журнал.</p>
      <div className="row end">
        <Btn onClick={onClose}>Отмена</Btn>
        <Btn variant="gold" disabled={busy || (!coins && !spins && !caps && !premium)} onClick={send}>Начислить {who}</Btn>
      </div>
    </Modal>
  );
}

function UserDetail({ id }: { id: string }) {
  const { data } = useGet<U>(`/admin/users/${id}`);
  const { busy, run } = useAct();
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const [coins, setCoins] = useState<number | null>(0);
  const [spins, setSpins] = useState<number | null>(0);
  const [notes, setNotes] = useState<string | null>(null);
  const [tab, setTab] = useState<'spins' | 'payments' | 'withdrawals' | 'inventory' | 'referrals' | 'risk' | 'links'>('spins');
  if (!data) return <div className="skeleton" style={{ height: 240 }} />;
  const u = data.user;
  const inv = [`/admin/users/${id}`, '/admin/users?'];

  const ban = (kind: 'BAN' | 'SHADOW' | 'WITHDRAW_BLOCK') => {
    if (reason.trim().length < 2) return toast('Укажите причину', true);
    void run(() => post(`/admin/users/${u.id}/ban`, { kind, reason, ...(until && { until: new Date(until).toISOString() }) }), 'Сохранено', inv);
  };

  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label={userLabel(u)} value={u.firstName ?? '—'} sub={<span className="mono">{u.telegramId}</span>} />
        <Stat label="Звёзды" value={u.coins} />
        <Stat label="Обычные / премиум крутки" value={`${u.spinsBalance + u.exchangeSpins} / ${u.paidSpins ?? 0}`} />
        <Stat label="Stars потрачено" value={u.starsSpent} />
        <Stat label="Прокрутов / выигрышей" value={`${u.totalSpins} / ${u.totalWins}`} />
        <Stat label="Серия" value={u.streakDays} sub={`день ${u.lastStreakDay ?? '—'}`} />
        <Stat label="Риск" value={u.riskScore} sub={<StatusBadge status={u.status} />} />
        <Stat label="Капча" value={u.captchaPassedAt ? 'пройдена' : 'нет'} sub={`провалов ${u.captchaFailTotal}`} />
        <Stat label="Пригласил" value={data.invitedBy ? userLabel(data.invitedBy.referrer) : '—'} />
      </div>

      <div className="grid-2">
        <Card title="Бан и ограничения">
          <Input label="Причина" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Input label="До (пусто — бессрочно)" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
          <div className="row">
            <Btn variant="danger" disabled={busy} onClick={() => ban('BAN')}>Бан</Btn>
            <Btn disabled={busy} onClick={() => ban('SHADOW')}>Теневой бан</Btn>
            <Btn disabled={busy} onClick={() => ban('WITHDRAW_BLOCK')}>Блок вывода</Btn>
            <Btn disabled={busy} onClick={() => run(() => post(`/admin/users/${u.id}/unban`, { kind: 'ALL' }), 'Ограничения сняты', inv)}>Снять всё</Btn>
          </div>
        </Card>
        <Card title="Ручное начисление / списание">
          <div className="grid-2">
            <NumberInput label="Звёзды (±)" value={coins} onChange={setCoins} />
            <NumberInput label="Прокруты (±)" value={spins} onChange={setSpins} />
          </div>
          <Input label="Причина" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="row">
            <Btn variant="gold" disabled={busy || (!coins && !spins)} onClick={() => run(() => post(`/admin/users/${u.id}/balance`, { coins: coins ?? 0, spins: spins ?? 0, reason: reason || 'manual' }, { confirm: `Изменить баланс игрока: звёзды ${coins ?? 0}, прокруты ${spins ?? 0}` }), 'Баланс изменён', inv)}>
              Применить
            </Btn>
            <Btn disabled={busy} onClick={() => run(() => post(`/admin/users/${u.id}/reset-streak`), 'Серия сброшена', inv)}>Сбросить серию</Btn>
          </div>
        </Card>
      </div>

      <Card title="Заметки">
        <TextArea label="Заметки модератора" value={notes ?? u.notes ?? ''} onChange={(e) => setNotes(e.target.value)} />
        <div className="row end">
          <Btn disabled={busy || notes === null} onClick={() => run(() => post(`/admin/users/${u.id}/notes`, { notes: notes ?? '' }), 'Заметка сохранена', inv)}>Сохранить</Btn>
        </div>
      </Card>

      <Card>
        <div className="row" role="tablist">
          {(['spins', 'payments', 'withdrawals', 'inventory', 'referrals', 'risk', 'links'] as const).map((t) => (
            <Btn key={t} role="tab" aria-selected={tab === t} variant={tab === t ? 'gold' : 'glass'} onClick={() => setTab(t)}>
              {{ spins: 'Прокруты', payments: 'Платежи', withdrawals: 'Выводы', inventory: 'Инвентарь', referrals: 'Рефералы', risk: 'Риск', links: 'Связи' }[t]}
            </Btn>
          ))}
        </div>
        <div style={{ marginTop: 12 }}>
          {tab === 'spins' && <Table rows={data.spins} rowKey={(s: U) => s.id} columns={[{ key: 'd', title: 'Время', render: (s: U) => dt(s.createdAt) }, { key: 'p', title: 'Приз', render: (s: U) => s.prize.name }, { key: 'src', title: 'Источник', render: (s: U) => s.source }, { key: 'c', title: 'Шанс', align: 'right', render: (s: U) => `${s.chancePpm / 10000}%` }, { key: 'sh', title: 'Тень', render: (s: U) => (s.shadow ? 'да' : '') }]} />}
          {tab === 'payments' && <Table rows={data.payments} rowKey={(p: U) => p.id} columns={[{ key: 'd', title: 'Время', render: (p: U) => dt(p.createdAt) }, { key: 'pu', title: 'Назначение', render: (p: U) => ru(p.purpose) }, { key: 'a', title: 'Stars', align: 'right', render: (p: U) => p.amountStars }, { key: 's', title: 'Статус', render: (p: U) => <StatusBadge status={p.status} /> }]} />}
          {tab === 'withdrawals' && <Table rows={data.withdrawals} rowKey={(w: U) => w.id} columns={[{ key: 'd', title: 'Время', render: (w: U) => dt(w.createdAt) }, { key: 'p', title: 'Подарок', render: (w: U) => w.prize.name }, { key: 's', title: 'Статус', render: (w: U) => <StatusBadge status={w.status} /> }, { key: 'e', title: 'Ошибка', render: (w: U) => w.errorCode ?? '' }]} />}
          {tab === 'inventory' && <Table rows={data.inventory} rowKey={(i: U) => i.id} columns={[{ key: 'd', title: 'Получен', render: (i: U) => dt(i.createdAt) }, { key: 'p', title: 'Подарок', render: (i: U) => i.prize.name }, { key: 'src', title: 'Источник', render: (i: U) => i.source }, { key: 's', title: 'Статус', render: (i: U) => i.status }]} />}
          {tab === 'referrals' && <Table rows={data.referrals} rowKey={(r: U) => r.id} columns={[{ key: 'd', title: 'Дата', render: (r: U) => dt(r.createdAt) }, { key: 'u', title: 'Друг', render: (r: U) => userLabel(r.referred) }, { key: 'sp', title: 'Прокруты', align: 'right', render: (r: U) => r.referred.totalSpins }, { key: 'rk', title: 'Риск', align: 'right', render: (r: U) => r.referred.riskScore }, { key: 's', title: 'Статус', render: (r: U) => <StatusBadge status={r.status} /> }]} />}
          {tab === 'risk' && <Table rows={data.riskEvents} rowKey={(e: U) => e.id} columns={[{ key: 'd', title: 'Время', render: (e: U) => dt(e.createdAt) }, { key: 'a', title: 'Действие', render: (e: U) => e.action }, { key: 's', title: 'Скор', align: 'right', render: (e: U) => e.score }, { key: 'de', title: 'Решение', render: (e: U) => e.decision }, { key: 'sg', title: 'Сигналы', render: (e: U) => JSON.parse(e.signalsJson).map((s: U) => s.name).join(', ') }]} />}
          {tab === 'links' && <Links data={data.links} />}
        </div>
      </Card>
      {data.loginEvents?.length > 0 && (
        <Card title="Последние входы и IP">
          <Table rows={data.loginEvents} rowKey={(e: U) => e.id} columns={[{ key: 'd', title: 'Время', render: (e: U) => dt(e.createdAt) }, { key: 'ip', title: 'IP', render: (e: U) => <span className="mono">{e.ip ?? '—'}</span> }, { key: 'r', title: 'IP регистрации', render: () => <span className="mono">{data.user.registrationIp ?? '—'}</span> }]} />
        </Card>
      )}
      {data.bans.length > 0 && (
        <Card title="История банов">
          <Table rows={data.bans} rowKey={(b: U) => b.id} columns={[{ key: 'd', title: 'Время', render: (b: U) => dt(b.createdAt) }, { key: 'k', title: 'Тип', render: (b: U) => b.kind }, { key: 'r', title: 'Причина', render: (b: U) => b.reason }, { key: 'by', title: 'Кем', render: (b: U) => b.createdBy }, { key: 'l', title: 'Снят', render: (b: U) => dt(b.liftedAt) }]} />
        </Card>
      )}
    </div>
  );
}

export function Links({ data }: { data: U }) {
  return (
    <div className="grid-2">
      <div>
        <h3>Устройства ({data.devices.length})</h3>
        <Table rows={data.devices} rowKey={(d: U) => d.id} columns={[{ key: 'h', title: 'Отпечаток', render: (d: U) => <span className="mono">{d.hash.slice(0, 12)}</span> }, { key: 'ip', title: 'IP', render: (d: U) => d.ip ?? '—' }, { key: 'p', title: 'Платформа', render: (d: U) => d.platform ?? '—' }, { key: 'n', title: 'Раз', align: 'right', render: (d: U) => d.seenCount }]} />
      </div>
      <div>
        <h3>Общие устройства и IP</h3>
        <Table
          rows={[...data.byDevice.map((x: U) => ({ ...x, via: 'устройство' })), ...data.byIp.map((x: U) => ({ ...x, via: `IP ${x.ip}` }))]}
          rowKey={(x: U) => `${x.userId}-${x.via}`}
          empty="Связей нет"
          columns={[{ key: 'u', title: 'Аккаунт', render: (x: U) => userLabel(x.user) }, { key: 'v', title: 'Через', render: (x: U) => x.via }, { key: 'r', title: 'Риск', align: 'right', render: (x: U) => x.user.riskScore }, { key: 's', title: 'Статус', render: (x: U) => <StatusBadge status={x.user.status} /> }]}
        />
      </div>
    </div>
  );
}
