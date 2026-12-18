import { useEffect, useState } from 'react';
import { Badge, Btn, Card, Check, Input, NumberInput, Table } from '../ui';
import { dt, post, put } from '../api';
import { toast, useAct, useGet, userLabel } from '../lib';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

/** Входы и IP: сколько аккаунтов с одного IP, последние входы, бан всех с IP, настройки защиты. */
export function IpSection() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data } = useGet<X>(`/admin/ip${query ? `?q=${encodeURIComponent(query)}` : ''}`);
  const { busy, run } = useAct();
  const [cfg, setCfg] = useState<X | null>(null);
  useEffect(() => {
    if (data?.settings) setCfg(data.settings);
  }, [data?.settings]);
  const inv = ['/admin/ip'];

  return (
    <div className="stack">
      {cfg && (
        <Card title="Защита от мультиаккаунтов" actions={<Btn variant="gold" disabled={busy} onClick={() => run(() => put('/admin/ip/settings', cfg), 'Настройки защиты сохранены', inv)}>Сохранить</Btn>}>
          <p className="muted">При превышении лимита администратор получит уведомление. Общий IP сам по себе не блокирует игроков. Адрес регистрации может отличаться от IP последнего входа.</p>
          <Btn disabled={busy} onClick={() => run(async () => {
            const { count } = await post<{ count: number }>('/admin/ip/lift-automatic', {}, { confirm: 'Снять старые автоматические блокировки по IP у 500 игроков за один раз? Ручные баны сохранятся.' });
            toast(`Снято автобанов по IP: ${count}${count === 500 ? '. Повторите для следующей группы.' : ''}`);
          }, undefined, inv)}>Снять старые автобаны по IP</Btn>
          <Check label="Защита включена" checked={Boolean(cfg.enabled)} onChange={(v) => setCfg({ ...cfg, enabled: v })} />
          <div className="row">
            <NumberInput label="Сколько аккаунтов можно с одного IP" value={cfg.maxAccountsPerIp} min={1} onChange={(v) => setCfg({ ...cfg, maxAccountsPerIp: Math.max(1, Math.round(v ?? 3)) })} />
            <NumberInput label="За сколько часов считать" value={cfg.windowHours} min={1} onChange={(v) => setCfg({ ...cfg, windowHours: Math.max(1, Math.round(v ?? 24)) })} />
          </div>
          <Input label="Белый список IP (через запятую)" value={(cfg.whitelist ?? []).join(', ')} onChange={(e) => setCfg({ ...cfg, whitelist: e.target.value.split(',').map((s: string) => s.trim()).filter(Boolean) })} hint="Например, общий Wi‑Fi вашего офиса" />
        </Card>
      )}
      <Card title="Поиск">
        <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <Input label="IP, Telegram ID или @username" value={q} onChange={(e) => setQ(e.target.value)} />
          <Btn type="submit">Найти</Btn>
          {query && <Btn variant="ghost" onClick={() => { setQ(''); setQuery(''); }}>Сбросить</Btn>}
        </form>
      </Card>
      <Card title="IP при регистрации">
        <Table
          rows={data?.top}
          rowKey={(r: X) => r.ip}
          empty="Пока нет данных о входах"
          columns={[
            { key: 'ip', title: 'IP', render: (r: X) => <span className="mono">{r.ip}</span> },
            { key: 'a', title: 'Аккаунтов', render: (r: X) => r.accounts },
            { key: 'b', title: 'Заблокировано', render: (r: X) => (r.banned ? <Badge tone="bad">{r.banned}</Badge> : 0) },
            { key: 'p', title: 'Тип', render: (r: X) => (r.private ? <Badge>локальный, не учитывается</Badge> : 'внешний') },
            { key: 'x', title: '', render: (r: X) => (r.private ? null : <Btn variant="danger" disabled={busy || r.accounts === r.banned} onClick={() => run(() => post('/admin/ip/ban', { ip: r.ip }, { confirm: `Заблокировать всех игроков с IP ${r.ip}? Админов это не затронет.` }), 'Игроки с этого IP заблокированы', inv)}>Забанить всех с IP</Btn>) },
          ]}
        />
      </Card>
      <Card title="Последние входы">
        <Table
          rows={data?.recent}
          rowKey={(e: X) => e.id}
          empty="Входов пока не было"
          columns={[
            { key: 'd', title: 'Время', render: (e: X) => dt(e.createdAt) },
            { key: 'u', title: 'Игрок', render: (e: X) => userLabel(e.user) },
            { key: 'ip', title: 'IP', render: (e: X) => <span className="mono">{e.ip ?? 'IP не передан'}</span> },
            { key: 's', title: 'Статус', render: (e: X) => (e.user?.status === 'BANNED' ? <Badge tone="bad">заблокирован</Badge> : e.user?.status === 'SUSPICIOUS' ? <Badge tone="gold">подозрительный</Badge> : <Badge tone="ok">активен</Badge>) },
          ]}
        />
      </Card>
    </div>
  );
}
