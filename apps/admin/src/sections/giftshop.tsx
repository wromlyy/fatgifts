import { RANDOM_NFT_SHOP_ITEM_ID } from '@fw/shared';
import { useEffect, useState } from 'react';
import { Badge, Btn, Card, Check, Input, NumberInput, Select, Stat, Table, TextArea } from '../ui';
import { dt, get, post, put, upload } from '../api';
import { toast, useAct, useGet, userLabel } from '../lib';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

const STATUS: Record<string, [string, 'ok' | 'bad' | undefined]> = {
  SENT: ['Отправлен', 'ok'],
  INVENTORY: ['Добавлен в инвентарь', 'ok'],
  FAILED: ['Ошибка, звёзды вернулись', 'bad'],
  PENDING: ['Отправляется', undefined],
  MANUAL: ['Ждёт выдачи', undefined],
};

/** Подарки Telegram за звёзды с баланса игрока. Бот платит Telegram из своего баланса Stars. */
export function GiftShop() {
  const { data } = useGet<X>('/admin/gift-shop');
  const { busy, run } = useAct();
  const [uploading, setUploading] = useState(false);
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
  const items: X[] = cfg.customItems ?? [];
  const setItems = (next: X[]) => setCfg({ ...cfg, customItems: next });
  const setItem = (i: number, patch: X) => setItems(items.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  const onFile = async (i: number, f?: File) => {
    if (!f) return;
    try {
      setUploading(true);
      const imageUrl = await upload(f, 'prizes');
      setCfg((prev: X) => ({ ...prev, customItems: prev.customItems.map((it: X) => it.id === items[i].id ? { ...it, imageUrl } : it) }));
      toast('Картинка загружена, нажмите «Сохранить»');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setUploading(false);
    }
  };
  const addItem = () => setItems([...items, { id: `p_${Date.now().toString(36)}`, name: 'Новый товар', type: '', telegramGiftId: '', imageUrl: '', priceStars: 100, mode: 'MANUAL', enabled: true, buyerText: '' }]);
  const itemName = (giftId: string) => items.find((it) => `item_${it.id}` === giftId)?.name;
  const save = () => run(() => put('/admin/gift-shop/settings', cfg), 'Настройки магазина сохранены', ['/admin/gift-shop']);

  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label="Магазин" value={cfg.enabled ? 'открыт' : 'закрыт'} />
        <Stat label="Баланс бота, Stars" value={data.botBalance ?? 'нет данных'} />
        <Stat label="Подарков в каталоге" value={data.gifts.length} />
        <Stat label="Покупок (последние)" value={data.history.length} />
      </div>
      <Card title="Настройки" actions={<Btn variant="gold" disabled={busy || uploading} onClick={save}>Сохранить</Btn>}>
        <p className="muted">Игрок платит звёздами со своего баланса, а Telegram списывает Stars с баланса бота. Если у бота не хватит Stars, покупка не пройдёт, звёзды вернутся игроку, а админам придёт уведомление.</p>
        <Check label="Магазин открыт для игроков" checked={Boolean(cfg.enabled)} onChange={(v) => setCfg({ ...cfg, enabled: v })} />
        <div className="row">
          <NumberInput label="Наценка, %" value={cfg.markupPercent} min={0} onChange={(v) => setCfg({ ...cfg, markupPercent: Math.max(0, v ?? 0) })} hint="0 — игрок платит столько же, сколько стоит подарок" />
          <NumberInput label="Покупок в день на игрока" value={cfg.dailyLimitPerUser} min={0} onChange={(v) => setCfg({ ...cfg, dailyLimitPerUser: Math.max(0, Math.round(v ?? 0)) })} />
        </div>
      </Card>
      <Card title="Товары в инвентаре" actions={<><Btn onClick={addItem}>Добавить товар</Btn><Btn variant="gold" disabled={busy || uploading} onClick={save}>Сохранить</Btn></>}>
        <p className="muted">Игрок платит звёздами с баланса. Для NFT с конкретным номером выберите ручную выдачу и обработайте заявку в истории покупок. Автовыдача отправляет обычный подарок из каталога Telegram за Stars бота.</p>
        {items.length === 0 && <p className="muted">Своих товаров пока нет.</p>}
        {items.map((it, i) => (
          <div key={it.id} className="stack" style={{ borderTop: '1px solid var(--c-line, #3a3a3c)', paddingTop: 12 }}>
            <div className="row" style={{ alignItems: 'center' }}>
              <span style={{ width: 72, height: 72, borderRadius: 12, display: 'grid', placeItems: 'center', flex: 'none' }}>
                {it.imageUrl ? <img src={it.imageUrl} alt="Предпросмотр" width={64} height={64} style={{ objectFit: 'contain' }} /> : <span className="muted" style={{ fontSize: 12 }}>нет</span>}
              </span>
              <label className="btn btn-sm" htmlFor={`shop-file-${i}`}>Иконка без фона (PNG, WebP)</label>
              <input id={`shop-file-${i}`} type="file" disabled={uploading} accept="image/png,image/jpeg,image/webp,image/gif" style={{ position: 'absolute', left: -10000 }} onChange={(e) => onFile(i, e.target.files?.[0])} />
              <Check label="Продаётся" checked={Boolean(it.enabled)} onChange={(v) => setItem(i, { enabled: v })} />
              <Btn variant="danger" onClick={() => setItems(items.filter((_, k) => k !== i))}>Удалить</Btn>
            </div>
            <div className="row">
              <Input label="Тип" maxLength={32} placeholder="NFT, подарок…" value={it.type ?? ''} onChange={(e) => setItem(i, { type: e.target.value })} />
              <Input label="Название" maxLength={64} value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} />
              <NumberInput label="Цена, звёзд" value={it.priceStars} min={1} onChange={(v) => setItem(i, { priceStars: Math.max(1, Math.round(v ?? 1)) })} />
              {it.id === RANDOM_NFT_SHOP_ITEM_ID ? <p className="muted">В инвентарь. NFT выдаётся вручную после заявки на вывод.</p> : <Select label="Выдача" value={it.mode} onChange={(e) => setItem(i, { mode: e.target.value })} options={[['MANUAL', 'Ручная (выдаёт админ)'], ['GIFT', 'Автовыдача по ID подарка'], ['AUTO', 'Только сообщение в боте']]} />}
            </div>
            {it.id !== RANDOM_NFT_SHOP_ITEM_ID && it.mode === 'GIFT' && (
              <div className="row">
                <Input label="ID подарка Telegram" inputMode="numeric" maxLength={20} value={it.telegramGiftId ?? ''} onChange={(e) => setItem(i, { telegramGiftId: e.target.value.trim() })} hint="Укажите ID или выберите подарок из списка" />
                <Select label="Подарок и расход бота" value={it.telegramGiftId ?? ''} onChange={(e) => setItem(i, { telegramGiftId: e.target.value })} options={[[ '', 'Выберите подарок' ], ...data.gifts.map((g: X): [string, string] => [g.id, `${g.emoji ?? '🎁'} · ${g.starCount} ⭐ · ${g.id}`])]} />
              </div>
            )}
            <Input label="…или ссылка на картинку" value={it.imageUrl} onChange={(e) => setItem(i, { imageUrl: e.target.value })} placeholder="/shop/random-nft.png или https://…" />
            {it.id !== RANDOM_NFT_SHOP_ITEM_ID && <TextArea label="Текст покупателю после покупки" value={it.buyerText} rows={4} onChange={(e) => setItem(i, { buyerText: e.target.value })} hint="Бот отправит его в личку сразу после покупки" />}
          </div>
        ))}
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
            { key: 'g', title: 'Подарок', render: (p: X) => itemName(p.giftId) ?? <span className="mono">{p.giftId}</span> },
            { key: 'pr', title: 'Цена, звёзд', render: (p: X) => p.priceStars },
            { key: 's', title: 'Статус', render: (p: X) => { const [t, tone] = STATUS[p.status] ?? [p.status, undefined]; return <Badge tone={tone as never}>{t}</Badge>; } },
            { key: 'act', title: '', render: (p: X) => p.status === 'MANUAL' ? (
              <span className="row">
                <Btn variant="gold" disabled={busy} onClick={() => run(() => post(`/admin/gift-shop/purchases/${p.id}/fulfill`), 'Отмечено как выдано', ['/admin/gift-shop'])}>Выдано</Btn>
                <Btn variant="danger" disabled={busy} onClick={() => run(() => post(`/admin/gift-shop/purchases/${p.id}/reject`), 'Отклонено, звёзды возвращены', ['/admin/gift-shop'])}>Отклонить</Btn>
              </span>
            ) : null },
            { key: 'er', title: 'Причина', render: (p: X) => <span className="muted">{p.error ?? ''}</span> },
          ]}
        />
      </Card>
    </div>
  );
}
