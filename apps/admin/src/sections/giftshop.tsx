import { useEffect, useState } from 'react';
import { Badge, Btn, Card, Check, NumberInput, Stat, Table } from '../ui';
import { dt, get, put } from '../api';
import { useAct, useGet, userLabel } from '../lib';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

const STATUS: Record<string, [string, 'ok' | 'bad' | undefined]> = {
  SENT: ['Отправлен', 'ok'],
  FAILED: ['Ошибка, звёзды вернулись', 'bad'],
  PENDING: ['Отправляется', undefined],
};

/** Подарки Telegram за звёзды с баланса игрока. Бот платит Telegram из своего баланса Stars. */
export function GiftShop() {
  const { data } = useGet<X>('/admin/gift-shop');
  const { busy, run } = useAct();
  const [cfg, setCfg] = useState<X | null>(null);
  useEffect(() => {
    if (data?.settings) setCfg(data.settings);
  }, [data?.settings]);
  if (!data || !cfg) return <div className="skeleton" style={{ height: 240 }} />;

  const allowed: string[] = cfg.allowedGiftIds ?? [];
  const isOn = (id: string) => allowed.length === 0 || allowed.includes(id);
  const toggle = (id: string) => {
    const all = data.gifts.map((g: X) => g.id);
    const base = allowed.length === 0 ? all : allowed;
    const next = base.includes(id) ? base.filter((x: string) => x !== id) : [...base, id];
    setCfg({ ...cfg, allowedGiftIds: next.length === all.length ? [] : next });
  };
  const save = () => run(() => put('/admin/gift-shop/settings', cfg), 'Настройки магазина сохранены', ['/admin/gift-shop']);

  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label="Магазин" value={cfg.enabled ? 'открыт' : 'закрыт'} />
        <Stat label="Баланс бота, Stars" value={data.botBalance ?? 'нет данных'} />
        <Stat label="Подарков в каталоге" value={data.gifts.length} />
        <Stat label="Покупок (последние)" value={data.history.length} />
      </div>
      <Card title="Настройки" actions={<Btn variant="gold" disabled={busy} onClick={save}>Сохранить</Btn>}>
        <p className="muted">Игрок платит звёздами со своего баланса, а Telegram списывает Stars с баланса бота. Если у бота не хватит Stars, покупка не пройдёт, звёзды вернутся игроку, а админам придёт уведомление.</p>
        <Check label="Магазин открыт для игроков" checked={Boolean(cfg.enabled)} onChange={(v) => setCfg({ ...cfg, enabled: v })} />
        <div className="row">
          <NumberInput label="Наценка, %" value={cfg.markupPercent} min={0} onChange={(v) => setCfg({ ...cfg, markupPercent: Math.max(0, v ?? 0) })} hint="0 — игрок платит столько же, сколько стоит подарок" />
          <NumberInput label="Покупок в день на игрока" value={cfg.dailyLimitPerUser} min={0} onChange={(v) => setCfg({ ...cfg, dailyLimitPerUser: Math.max(0, Math.round(v ?? 0)) })} />
        </div>
      </Card>
      <Card title="Каталог подарков Telegram" actions={<Btn disabled={busy} onClick={() => run(() => get('/admin/gift-shop?refresh=1'), 'Каталог обновлён', ['/admin/gift-shop'])}>Обновить каталог</Btn>}>
        <Table
          rows={data.gifts}
          rowKey={(g: X) => g.id}
          empty="Каталог пуст: бот не подключён или Telegram не вернул подарки"
          columns={[
            { key: 'e', title: 'Подарок', render: (g: X) => <span>{g.emoji ?? '🎁'} <span className="muted mono">{g.id}</span></span> },
            { key: 'c', title: 'Стоит боту, Stars', render: (g: X) => g.starCount },
            { key: 'p', title: 'Цена для игрока, звёзд', render: (g: X) => Math.max(1, Math.ceil(g.starCount * (1 + (cfg.markupPercent || 0) / 100))) },
            { key: 'r', title: 'Осталось', render: (g: X) => (g.remaining == null ? 'без лимита' : g.remaining) },
            { key: 'a', title: 'Продаётся', render: (g: X) => <Check label="продаётся" checked={isOn(g.id)} onChange={() => toggle(g.id)} /> },
          ]}
        />
      </Card>
      <Card title="История покупок">
        <Table
          rows={data.history}
          rowKey={(p: X) => p.id}
          empty="Покупок пока не было"
          columns={[
            { key: 'd', title: 'Время', render: (p: X) => dt(p.createdAt) },
            { key: 'u', title: 'Игрок', render: (p: X) => userLabel(p.user) },
            { key: 'g', title: 'Подарок', render: (p: X) => <span className="mono">{p.giftId}</span> },
            { key: 'pr', title: 'Цена, звёзд', render: (p: X) => p.priceStars },
            { key: 's', title: 'Статус', render: (p: X) => { const [t, tone] = STATUS[p.status] ?? [p.status, undefined]; return <Badge tone={tone as never}>{t}</Badge>; } },
            { key: 'er', title: 'Причина', render: (p: X) => <span className="muted">{p.error ?? ''}</span> },
          ]}
        />
      </Card>
    </div>
  );
}
