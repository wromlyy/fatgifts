import { useEffect, useMemo, useState } from 'react';
import { Badge, Btn, Card, Check, Input, Modal, NumberInput, PercentInput, Select, Stat, Table, TextArea } from '../ui';
import { chanceOdds, chanceText, dt, del, post, ppmToPct, put, upload } from '../api';
import { toast, useAct, useGet, userLabel } from '../lib';
import { EmojiPanel, emojiSrc } from '../editor';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const PPM = 1_000_000;
const TYPES: [string, string][] = [['REAL', 'Реальный подарок'], ['VIRTUAL', 'Виртуальный'], ['COINS', 'Звёзды'], ['EMPTY', 'Пусто'], ['NFT', 'Ультра-редкий (NFT)'], ['CAPS', 'Коллекция (кепки и др.)']];


// ================================================================ Товары магазина копилки

function InventoryProducts({ prizes }: { prizes: P[] }) {
  const [edit, setEdit] = useState<P | null>(null);
  const { busy, run } = useAct();
  const products = prizes.filter((p) => ['REAL', 'VIRTUAL', 'NFT'].includes(p.type) && (p.coinValue > 0 || p.starCost > 0));
  const inv = ['/admin/prizes'];
  const add = () => setEdit({
    ...blank,
    slug: `store_${Date.now().toString(36)}`,
    name: 'Новый товар',
    imageUrl: '/prizes/gift.svg',
    type: 'VIRTUAL',
    coinValue: 100,
    starCost: 0,
    weightPpm: 0,
    premiumWeightPpm: 0,
    wheels: [],
    stock: null,
    telegramGiftId: null,
    withdrawable: true,
    enabled: true,
    withdrawMode: 'MANUAL',
    deliveryText: '',
  });
  return (
    <Card title={`Товары в инвентаре · ${products.length}`} actions={<Btn variant="gold" onClick={add}>+ Добавить товар</Btn>}>
      <p className="muted">Это отдельный каталог копилки. Новые товары создаются без сектора на колесе: задайте цену за внутренние Stars и/или Telegram Stars, остаток и способ выдачи. Для авто-выдачи цифрового товара укажите текст, который бот отправит покупателю. Конкретный NFT добавляется по ссылке в разделе «NFT».</p>
      <Table
        rows={products}
        rowKey={(p: P) => p.id}
        onRow={(p: P) => setEdit(p)}
        empty="Товаров пока нет"
        columns={[
          { key: 'n', title: 'Товар', render: (p: P) => <span><b>{p.name}</b><small className="muted" style={{ display: 'block' }}>{p.type}</small></span> },
          { key: 'c', title: 'Внутренние Stars', align: 'right', render: (p: P) => p.coinValue || '—' },
          { key: 's', title: 'Telegram Stars', align: 'right', render: (p: P) => p.starCost || p.coinValue || '—' },
          { key: 'q', title: 'Остаток', align: 'right', render: (p: P) => p.stock ?? '∞' },
          { key: 'm', title: 'Выдача', render: (p: P) => p.withdrawable ? (p.withdrawMode === 'MANUAL' ? 'вручную' : 'авто') : 'запрещена' },
          { key: 'e', title: 'Статус', render: (p: P) => p.enabled && (p.stock === null || p.stock > 0) ? <Badge tone="ok">в продаже</Badge> : <Badge tone="bad">выключен / нет остатка</Badge> },
        ]}
      />
      <Modal open={Boolean(edit)} title={edit?.id ? `Товар: ${edit.name}` : 'Новый товар в копилке'} onClose={() => setEdit(null)} wide>
        {edit && <PrizeForm prize={edit} busy={busy} onSave={async (p) => {
          if (!p.coinValue && !p.starCost) { toast('Укажите хотя бы одну цену', true); return; }
          if (p.type === 'VIRTUAL' && p.withdrawable && p.withdrawMode === 'AUTO' && !p.deliveryText?.trim()) { toast('Для авто-выдачи добавьте сообщение с товаром', true); return; }
          const payload = { ...strip(p), wheels: [], withdrawable: true };
          const ok = await run(() => p.id ? put(`/admin/prizes/${p.id}`, payload) : post('/admin/prizes', payload), 'Товар сохранён', inv);
          if (ok) setEdit(null);
        }} onDelete={edit.id ? async () => {
          await run(() => del(`/admin/prizes/${edit.id}`, { confirm: `Удалить или выключить товар «${edit.name}»?` }), 'Товар удалён или выключен', inv);
          setEdit(null);
        } : undefined} />}
      </Modal>
    </Card>
  );
}

// ================================================================ 3. Призы

const blank = { slug: '', name: '', imageUrl: '', type: 'REAL', coinValue: 0, coinsAmount: 0, weightPpm: 0, premiumWeightPpm: 0, wheels: ['REGULAR'], stock: null, telegramGiftId: null, starCost: 0, withdrawable: true, enabled: true, sortOrder: 0, visualWeight: 10, color: null, dailyLimit: null, weeklyLimit: null, withdrawMode: 'AUTO', deliveryText: '' };

export function Prizes() {
  const { data } = useGet<P[]>('/admin/prizes');
  const [edit, setEdit] = useState<P | null>(null);
  const { busy, run } = useAct();
  return (
    <div className="stack">
      <InventoryProducts prizes={data ?? []} />
      <Collectibles prizes={data ?? []} />
      <Card title="Призы" actions={<Btn variant="gold" onClick={() => setEdit({ ...blank })}>Добавить приз</Btn>}>
        <Table
          rows={data}
          rowKey={(p) => p.id}
          onRow={(p) => setEdit(p)}
          columns={[
            { key: 'i', title: '', render: (p) => <img src={p.imageUrl} alt="" width={36} height={36} style={{ objectFit: 'contain', background: '#12171e', borderRadius: 10 }} /> },
            { key: 'n', title: 'Название', render: (p) => <b>{p.name}</b> },
            { key: 't', title: 'Тип', render: (p) => TYPES.find(([k]) => k === p.type)?.[1] ?? p.type },
            { key: 'c', title: 'Звёзды', align: 'right', render: (p) => p.coinValue },
            { key: 'k', title: 'Колёса', render: (p) => <>{p.wheels?.includes('REGULAR') && <Badge tone="ice">обычное</Badge>} {p.wheels?.includes('PREMIUM') && <Badge tone="gold">премиум</Badge>}{!p.wheels?.length && <span className="muted">нет</span>}</> },
            {
              key: 'w',
              title: 'Вес: обычное / премиум',
              align: 'right',
              render: (p) => (
                <span className="tabular">
                  {p.wheels?.includes('REGULAR') ? ppmToPct(p.weightPpm) : '—'}
                  <span className="muted"> / </span>
                  {p.wheels?.includes('PREMIUM') ? (p.type === 'EMPTY' ? 'остальное' : p.type === 'REAL' || p.type === 'VIRTUAL' ? p.premiumWeightPpm : ppmToPct(p.premiumWeightPpm ?? 0)) : '—'}
                </span>
              ),
            },
            { key: 's', title: 'Остаток', align: 'right', render: (p) => p.stock ?? '∞' },
            { key: 'g', title: 'Gift ID', render: (p) => <span className="mono">{p.telegramGiftId ?? (p.type === 'REAL' ? <span className="bad">не задан</span> : '—')}</span> },
            { key: 'v', title: 'Ширина', align: 'right', render: (p) => p.visualWeight },
            { key: 'e', title: 'Статус', render: (p) => (p.enabled ? <Badge tone="ok">вкл</Badge> : <Badge>выкл</Badge>) },
          ]}
        />
      </Card>
      <Modal open={Boolean(edit)} title={edit?.id ? `Приз: ${edit.name}` : 'Новый приз'} onClose={() => setEdit(null)} wide>
        {edit && <PrizeForm prize={edit} busy={busy} onSave={async (p) => { const ok = await run(() => (p.id ? put(`/admin/prizes/${p.id}`, strip(p)) : post('/admin/prizes', strip(p))), 'Приз сохранён', ['/admin/prizes', '/admin/wheel']); if (ok) setEdit(null); }} onDelete={edit.id ? async () => { await run(() => del(`/admin/prizes/${edit.id}`, { confirm: `Удалить приз «${edit.name}»` }), 'Готово', ['/admin/prizes']); setEdit(null); } : undefined} />}
      </Modal>
    </div>
  );
}

function strip(p: P) {
  const { id: _i, createdAt: _c, updatedAt: _u, _count: _k, ...rest } = p;
  if (rest.type === 'NFT' && p.id) {
    delete rest.weightPpm; // вес NFT — только в разделе «Редкие призы»
    delete rest.premiumWeightPpm;
  }
  return rest;
}

function PrizeForm({ prize, busy, onSave, onDelete }: { prize: P; busy: boolean; onSave(p: P): void; onDelete?(): void }) {
  const [p, setP] = useState<P>(prize);
  const set = (k: string, v: unknown) => setP({ ...p, [k]: v });
  const onFile = async (f?: File) => {
    if (!f) return;
    try {
      set('imageUrl', await upload(f, 'prizes'));
      toast('Фото загружено');
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(p); }}>
      <div className="grid-2">
        <Input label="Название" value={p.name} onChange={(e) => set('name', e.target.value)} required />
        <Input label="Код (slug)" value={p.slug} onChange={(e) => set('slug', e.target.value)} pattern="[a-z0-9_-]{2,32}" required hint="латиница, 2–32 символа" />
        <Select label="Тип" value={p.type} onChange={(e) => { const type = e.target.value; setP({ ...p, type, withdrawMode: type === 'NFT' ? 'MANUAL' : p.withdrawMode ?? 'AUTO' }); }} options={TYPES} />
        <NumberInput label="Цена за внутренние Stars" value={p.coinValue} onChange={(v) => set('coinValue', v ?? 0)} min={0} />
        {p.type === 'COINS' && <NumberInput label="Начисляет звёзд" value={p.coinsAmount} onChange={(v) => set('coinsAmount', v ?? 0)} min={0} />}
        {p.type !== 'NFT' || !p.id ? (
          <>
            <PercentInput label={p.type === 'NFT' ? 'Шанс на обычном колесе, %' : 'Шанс на обычном колесе, %'} value={p.weightPpm} maxPercent={100} onChange={(v) => set('weightPpm', v)} />
            {p.type === 'REAL' || p.type === 'VIRTUAL' ? (
              <NumberInput label="Доля среди подарков на премиум-колесе" value={p.premiumWeightPpm ?? 0} onChange={(v) => set('premiumWeightPpm', Math.max(0, v ?? 0))} min={0} hint="Чем больше число, тем чаще этот подарок по сравнению с другими подарками" />
            ) : (
              <PercentInput label={p.type === 'NFT' ? 'Шанс на премиум-колесе, %' : 'Шанс на премиум-колесе, %'} value={p.premiumWeightPpm ?? 0} maxPercent={100} onChange={(v) => set('premiumWeightPpm', v)} />
            )}
          </>
        ) : (
          <p className="muted">Вес NFT на обоих колёсах меняется в разделе «Редкие призы».</p>
        )}
        <NumberInput label="Остаток (пусто — без лимита)" value={p.stock} onChange={(v) => set('stock', v)} min={0} />
        <Input label="telegramGiftId" value={p.telegramGiftId ?? ''} onChange={(e) => set('telegramGiftId', e.target.value || null)} hint="ID подарка из каталога (раздел «Подарочный аккаунт»)" />
        <NumberInput label="Цена через Telegram Stars" value={p.starCost} onChange={(v) => set('starCost', v ?? 0)} min={0} hint="0 — использовать цену внутренних Stars" />
        <NumberInput label="Ширина сектора (visualWeight)" value={p.visualWeight} onChange={(v) => set('visualWeight', v ?? 10)} min={1} hint="Визуальная ширина, не вероятность" />
        <NumberInput label="Порядок" value={p.sortOrder} onChange={(v) => set('sortOrder', v ?? 0)} />
        <Input label="Цвет сектора (#RRGGBB)" value={p.color ?? ''} onChange={(e) => set('color', e.target.value || null)} />
      </div>
      <div className="field">
        <label>Картинка приза</label>
        <div className="row" style={{ alignItems: 'center' }}>
          <span style={{ width: 72, height: 72, borderRadius: 12, background: '#2c2c2e', display: 'grid', placeItems: 'center', flex: 'none' }}>
            {p.imageUrl ? <img src={p.imageUrl} alt="Предпросмотр" width={64} height={64} style={{ objectFit: 'contain' }} /> : <span className="muted" style={{ fontSize: 12 }}>нет</span>}
          </span>
          <label className="btn btn-sm" htmlFor="prize-file">Загрузить картинку</label>
          <input id="prize-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" style={{ position: 'absolute', left: -10000 }} onChange={(e) => onFile(e.target.files?.[0])} />
          <span className="muted" style={{ fontSize: 12 }}>PNG, WebP, JPG или GIF</span>
        </div>
      </div>
      <Input label="…или ссылка на картинку" value={p.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} required placeholder="/prizes/bear.webp или https://…" />
      <div className="grid-2">
        <Select label="Режим выдачи" value={p.withdrawMode ?? (p.type === 'NFT' ? 'MANUAL' : 'AUTO')} onChange={(e) => set('withdrawMode', e.target.value)} options={[['MANUAL', 'Вручную — подтверждает админ'], ['AUTO', 'Автоматически']]} />
      </div>
      {p.type === 'VIRTUAL' && p.withdrawable && p.withdrawMode === 'AUTO' && (
        <TextArea label="Сообщение с товаром для авто-выдачи" value={p.deliveryText ?? ''} rows={4} maxLength={4000} onChange={(e) => set('deliveryText', e.target.value)} hint="Бот отправит этот текст покупателю после запроса на вывод. Не вставляйте сюда общий секретный ключ, если он должен быть уникальным для каждого покупателя." />
      )}
      {p.type === 'NFT' && <p className="muted" style={{ fontSize: 13 }}>Авто-выдача доступна только для конкретного NFT, добавленного по ссылке t.me/nft. Остальные NFT выдаются вручную.</p>}
      <div className="field">
        <label>На каких колёсах</label>
        <div className="row">
          <Check label="Обычное колесо" checked={(p.wheels ?? []).includes('REGULAR')} onChange={(v) => set('wheels', v ? [...new Set([...(p.wheels ?? []), 'REGULAR'])] : (p.wheels ?? []).filter((w: string) => w !== 'REGULAR'))} />
          <Check label="Премиум-колесо" checked={(p.wheels ?? []).includes('PREMIUM')} onChange={(v) => set('wheels', v ? [...new Set([...(p.wheels ?? []), 'PREMIUM'])] : (p.wheels ?? []).filter((w: string) => w !== 'PREMIUM'))} />
        </div>
        <small>Сектор добавится в конец колеса — порядок и ширину можно поменять в «Колесо и шансы».</small>
      </div>
      {p.type === 'NFT' && <p className="gold" style={{ fontSize: 13 }}>NFT выдаётся вручную: при выводе заявка придёт в «Выводы», подарок передаёте вы. Шанс задаётся в разделе «Редкие призы» (от 0 до 100%, вес берётся из «Пусто»).</p>}
      <div className="row">
        <Check label="Можно выводить" checked={p.withdrawable} onChange={(v) => set('withdrawable', v)} />
        <Check label="Включён" checked={p.enabled} onChange={(v) => set('enabled', v)} />
      </div>
      <div className="row end">
        {onDelete && <Btn variant="danger" onClick={onDelete}>Удалить</Btn>}
        <Btn variant="gold" type="submit" disabled={busy}>Сохранить</Btn>
      </div>
    </form>
  );
}

// ================================================================ 4. Шансы колеса

/**
 * Коллекции — призы «как кепки»: выпадают на колесе, игрок собирает N штук и забирает подарок.
 * При создании появляется приз-сектор (тип «коллекция») — поставьте его на колесо в «Колесо и шансы».
 */
/** Картинка коллекции: премиум-эмодзи или запасная кепка; если не загрузилась — 🧢. */
function ColIcon({ id, size = 30 }: { id: string | null; size?: number }) {
  const [bad, setBad] = useState(false);
  if (bad) return <span style={{ display: 'inline-grid', placeItems: 'center', width: size, height: size, fontSize: size * 0.7 }} aria-hidden>🧢</span>;
  return <img src={id ? emojiSrc(id) : '../prizes/cap.svg'} alt="" width={size} height={size} style={{ objectFit: 'contain' }} onError={() => setBad(true)} />;
}

function Collectibles({ prizes }: { prizes: P[] }) {
  const { data } = useGet<P[]>('/admin/collectibles');
  const [edit, setEdit] = useState<P | null>(null);
  const [pick, setPick] = useState(false);
  const { busy, run } = useAct();
  const gifts = prizes.filter((p) => ['REAL', 'VIRTUAL', 'NFT'].includes(p.type) && p.enabled);
  const inv = ['/admin/collectibles', '/admin/prizes', '/admin/wheel'];
  return (
    <Card title="Коллекции (как кепки)" actions={<Btn variant="gold" onClick={() => setEdit({ name: '', target: 4, rewardPrizeId: gifts[0]?.id ?? '', emojiId: null, enabled: true })}>+ Новая коллекция</Btn>}>
      <p className="muted" style={{ marginTop: 0 }}>Выпадают на колесе вместо звёзд. Собрал нужное число — забрал подарок. Новая коллекция сразу появляется в списке призов — добавьте её сектором на нужное колесо.</p>
      <Table
        rows={data}
        rowKey={(c: P) => c.id}
        onRow={(c: P) => setEdit(c)}
        empty="Коллекций пока нет"
        columns={[
          { key: 'i', title: '', render: (c: P) => <ColIcon id={c.emojiId} /> },
          { key: 'n', title: 'Название', render: (c: P) => <b>{c.name}</b> },
          { key: 't', title: 'Собрать', align: 'right', render: (c: P) => c.target },
          { key: 'r', title: 'Награда', render: (c: P) => prizes.find((p) => p.id === c.rewardPrizeId)?.name ?? '—' },
          { key: 'w', title: 'На колёсах', render: (c: P) => (c.sectors ? <Badge tone="ok">{c.sectors} сект.</Badge> : <Badge tone="bad">нет — добавьте</Badge>) },
          { key: 'h', title: 'У игроков', align: 'right', render: (c: P) => `${c.total} (${c.holders} чел.)` },
          { key: 'e', title: '', render: (c: P) => (c.enabled ? <Badge tone="ok">вкл</Badge> : <Badge>выкл</Badge>) },
        ]}
      />
      <Modal open={Boolean(edit)} title={edit?.id ? `Коллекция: ${edit.name}` : 'Новая коллекция'} onClose={() => { setEdit(null); setPick(false); }}>
        {edit && (
          <form onSubmit={(e) => { e.preventDefault(); void run(() => post('/admin/collectibles', { id: edit.id, name: edit.name, emojiId: edit.emojiId, target: Number(edit.target), rewardPrizeId: edit.rewardPrizeId, enabled: edit.enabled }), 'Коллекция сохранена', inv).then((r) => r && setEdit(null)); }}>
            <Input label="Название (во множественном числе)" value={edit.name} maxLength={40} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Кепки, Сердечки, Ключи…" required />
            <div className="field">
              <label>Картинка — премиум-эмодзи</label>
              <div className="row">
                {edit.emojiId ? <ColIcon id={edit.emojiId} size={40} /> : <span className="muted">не выбрано — будет кепка</span>}
                <Btn className="btn-sm" onClick={() => setPick((v) => !v)}>😀 {edit.emojiId ? 'Сменить' : 'Выбрать'} эмодзи</Btn>
              </div>
              {pick && <EmojiPanel onPick={(x) => { if (x.id) { setEdit({ ...edit, emojiId: x.id }); setPick(false); } else toast('Выберите премиум-эмодзи из пака'); }} />}
            </div>
            <div className="grid-2">
              <NumberInput label="Сколько собрать" value={edit.target} min={1} onChange={(v) => setEdit({ ...edit, target: v ?? 1 })} />
              <Select label="Подарок за коллекцию" value={edit.rewardPrizeId} onChange={(e) => setEdit({ ...edit, rewardPrizeId: e.target.value })} options={gifts.map((g) => [g.id, `${g.name} · ★ ${g.coinValue}`] as [string, string])} />
            </div>
            <Check label="Включена" checked={edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} />
            <div className="row end">
              {edit.id && <Btn variant="danger" disabled={busy} onClick={() => run(() => del(`/admin/collectibles/${edit.id}`, { confirm: `Удалить коллекцию «${edit.name}»? Если у игроков есть накопления — она только выключится.` }), 'Готово', inv).then(() => setEdit(null))}>Удалить</Btn>}
              <Btn onClick={() => setEdit(null)}>Отмена</Btn>
              <Btn variant="gold" type="submit" disabled={busy || edit.name.trim().length < 2 || !edit.rewardPrizeId}>Сохранить</Btn>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  );
}

export function WheelEditor() {
  const { data } = useGet<P>('/admin/wheel');
  const { busy, run } = useAct();
  const [sectors, setSectors] = useState<P[]>([]);
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [sim, setSim] = useState<P | null>(null);
  const [simCfg, setSimCfg] = useState({ spins: 100_000, chancePpm: 10_000, starsPerSpin: 8.5 });
  // Какое колесо редактируем: обычное (бесплатные крутки) или премиум (за Stars).
  const [wheel, setWheel] = useState<'REGULAR' | 'PREMIUM'>('REGULAR');
  const [pWeights, setPWeights] = useState<Record<string, number>>({});
  const [titles, setTitles] = useState<{ regularTitle: string; premiumTitle: string; premiumSpinCoins: number } | null>(null);

  useEffect(() => {
    if (!data) return;
    setSectors(data.sectors.filter((s: P) => (s.wheel ?? 'REGULAR') === wheel).map((s: P) => ({ id: s.id, prizeId: s.prizeId, visualWeight: s.visualWeight, label: s.label, enabled: s.enabled })));
    setWeights(Object.fromEntries(data.prizes.map((p: P) => [p.id, p.weightPpm])));
    setPWeights(Object.fromEntries(data.prizes.map((p: P) => [p.id, p.premiumWeightPpm ?? 0])));
    setTitles({ regularTitle: data.wheels?.regularTitle ?? 'Обычное колесо', premiumTitle: data.wheels?.premiumTitle ?? 'Премиум-колесо', premiumSpinCoins: data.wheels?.premiumSpinCoins ?? 10 });
    setSimCfg((c) => ({ ...c, chancePpm: data.chance.basePpm }));
  }, [data, wheel]);

  const enabledPrizes = useMemo(() => (data?.prizes ?? []).filter((p: P) => p.enabled), [data]);
  const total = enabledPrizes.reduce((a: number, p: P) => a + (weights[p.id] ?? 0), 0);
  const prizeById = new Map<string, P>((data?.prizes ?? []).map((p: P) => [p.id, p] as [string, P]));
  if (!data) return <div className="skeleton" style={{ height: 300 }} />;

  const move = (i: number, d: number) => {
    const next = [...sectors];
    const [s] = next.splice(i, 1);
    next.splice(i + d, 0, s);
    setSectors(next);
  };

  const mode: 'SINGLE' | 'DUAL' = data.wheels?.mode ?? 'SINGLE';
  const premiumOn = (data.sectors as P[]).filter((x) => x.wheel === 'PREMIUM').map((x) => x.prizeId);
  const regularOn = (data.sectors as P[]).filter((x) => (x.wheel ?? 'REGULAR') === 'REGULAR').map((x) => x.prizeId);
  return (
    <div className="stack">
      <Card title="Колёса">
        <div className="opts2" role="group" aria-label="Режим колёс" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <button type="button" className="opt2" aria-pressed={mode === 'SINGLE'} disabled={busy} onClick={() => run(() => put('/admin/wheel/mode', { mode: 'SINGLE' }), 'Одно колесо', ['/admin/wheel'])}>
            Одно колесо, две крутки<small>обычная и премиум крутят одно колесо, у премиум шанс ×{data.chance.paidMultiplier}</small>
          </button>
          <button type="button" className="opt2" aria-pressed={mode === 'DUAL'} disabled={busy} onClick={() => run(() => put('/admin/wheel/mode', { mode: 'DUAL' }), 'Два колеса', ['/admin/wheel'])}>
            Два колеса с разными призами<small>обычное — бесплатно раз в 24 ч; премиум — за Stars, шанс ×{data.chance.paidMultiplier}</small>
          </button>
        </div>
        {titles && (
          <div className="grid-2" style={{ marginTop: 12, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
            <NumberInput label="Цена премиум-крутки звёздами с баланса" value={titles.premiumSpinCoins} min={0} onChange={(v) => setTitles({ ...titles, premiumSpinCoins: v ?? 0 })} hint="0 — премиум только за Telegram Stars (пакеты в «Платежи и Stars»)" />
          </div>
        )}
        {titles && mode === 'DUAL' && (
          <div className="grid-2" style={{ marginTop: 12 }}>
            <Input label="Название обычного колеса" value={titles.regularTitle} maxLength={40} onChange={(e) => setTitles({ ...titles, regularTitle: e.target.value })} />
            <Input label="Название премиум-колеса" value={titles.premiumTitle} maxLength={40} onChange={(e) => setTitles({ ...titles, premiumTitle: e.target.value })} />
          </div>
        )}
        <div className="row" style={{ marginTop: 8 }}>
          {titles && <Btn variant="gold" disabled={busy} onClick={() => run(() => put('/admin/wheel/mode', titles), 'Сохранено', ['/admin/wheel'])}>{mode === 'DUAL' ? 'Сохранить цену и названия' : 'Сохранить цену'}</Btn>}
          <span className="muted" style={{ fontSize: 13 }}>Множитель шанса премиум-круток — «Настройки → Шанс → Прокрут за Stars: шанс ×N».</span>
        </div>
        <div className="seg-ctl" role="tablist" aria-label="Какое колесо редактировать" style={{ marginTop: 14 }}>
          <button type="button" role="tab" aria-pressed={wheel === 'REGULAR'} aria-selected={wheel === 'REGULAR'} onClick={() => setWheel('REGULAR')}>Обычное колесо</button>
          <button type="button" role="tab" aria-pressed={wheel === 'PREMIUM'} aria-selected={wheel === 'PREMIUM'} onClick={() => setWheel('PREMIUM')}>⭐ Премиум-колесо{mode === 'SINGLE' ? ' (выключено)' : ''}</button>
        </div>
      </Card>
      <div className="grid-2">
        <Card title={wheel === 'PREMIUM' ? 'Премиум-колесо: предпросмотр' : 'Обычное колесо: предпросмотр'}>
          <WheelPreview sectors={sectors} prizeById={prizeById} premium={wheel === 'PREMIUM'} />
          <p className="muted">Ширина секторов — только визуальная. Остановку определяет сервер по вероятностям.</p>
        </Card>
        <Card title="Сектора" actions={<Btn onClick={() => setSectors([...sectors, { prizeId: enabledPrizes[0]?.id, visualWeight: 10, enabled: true }])}>+ сектор</Btn>}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>#</th><th>Приз</th><th>Ширина</th><th></th></tr></thead>
              <tbody>
                {sectors.map((s, i) => (
                  <tr key={s.id ?? `n${i}`}>
                    <td>{i + 1}</td>
                    <td>
                      <select aria-label={`Приз сектора ${i + 1}`} value={s.prizeId} onChange={(e) => setSectors(sectors.map((x, j) => (j === i ? { ...x, prizeId: e.target.value } : x)))}>
                        {data.prizes.map((p: P) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </td>
                    <td style={{ width: 90 }}>
                      <input aria-label={`Ширина сектора ${i + 1}`} type="number" min={4} max={100} value={s.visualWeight} onChange={(e) => setSectors(sectors.map((x, j) => (j === i ? { ...x, visualWeight: Number(e.target.value) } : x)))} />
                    </td>
                    <td className="r">
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        <Btn variant="ghost" aria-label="Выше" disabled={i === 0} onClick={() => move(i, -1)}>↑</Btn>
                        <Btn variant="ghost" aria-label="Ниже" disabled={i === sectors.length - 1} onClick={() => move(i, 1)}>↓</Btn>
                        <Btn variant="ghost" aria-label="Удалить сектор" onClick={() => setSectors(sectors.filter((_, j) => j !== i))}>✕</Btn>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row end">
            <Btn variant="gold" disabled={busy} onClick={() => run(() => put('/admin/wheel/sectors', { wheel, sectors: sectors.map((s) => ({ ...s, visualWeight: Math.max(4, s.visualWeight) })) }), 'Сектора сохранены', ['/admin/wheel'])}>Сохранить сектора</Btn>
          </div>
        </Card>
      </div>

      {wheel === 'PREMIUM' && (
        <Card title="Вероятности на премиум-колесе">
          <p className="muted" style={{ marginTop: 0 }}>Подарки: число — доля среди подарков (общий шанс получить подарок = шанс игрока ×{data.chance.paidMultiplier}). Коллекции и звёзды: шанс в процентах. «Мимо» — всё остальное.</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Приз</th><th>Тип</th><th className="r">Шанс, % / доля</th></tr></thead>
              <tbody>
                {enabledPrizes.filter((p: P) => premiumOn.includes(p.id) && p.type !== 'EMPTY').map((p: P) => (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td>{p.type === 'CAPS' ? 'коллекция, %' : p.type === 'COINS' ? 'звёзды, %' : p.type === 'NFT' ? 'NFT, %' : 'подарок, доля'}</td>
                    <td className="r" style={{ width: 160 }}>
                      {p.type === 'REAL' || p.type === 'VIRTUAL'
                        ? <input aria-label={`Доля ${p.name} на премиум-колесе`} type="number" min={0} value={pWeights[p.id] ?? 0} onChange={(e) => setPWeights({ ...pWeights, [p.id]: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
                        : <input aria-label={`Шанс ${p.name} на премиум-колесе, %`} type="number" min={0} max={100} step={0.0001} inputMode="decimal" value={(pWeights[p.id] ?? 0) / 10_000} onChange={(e) => setPWeights({ ...pWeights, [p.id]: Math.round(Math.min(100, Math.max(0, Number(e.target.value) || 0)) * 10_000) })} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row end">
            <Btn variant="gold" disabled={busy} onClick={() => run(() => put('/admin/wheel/premium-weights', { weights: Object.fromEntries(Object.entries(pWeights).filter(([id]) => premiumOn.includes(id))) }), 'Сохранено', ['/admin/wheel'])}>Сохранить вероятности премиум-колеса</Btn>
          </div>
        </Card>
      )}
      {wheel === 'REGULAR' && (
      <Card
        title="Шансы выпадения на обычном колесе, %"
        actions={
          <>
            {['easy', 'medium', 'hard'].map((n) => (
              <Btn key={n} disabled={busy} onClick={() => run(() => post('/admin/wheel/preset', { name: n }), 'Пресет применён', ['/admin/wheel'])}>
                {{ easy: 'Лёгкий', medium: 'Средний', hard: 'Жёсткий' }[n]}
              </Btn>
            ))}
          </>
        }
      >
        {(() => {
          const emptyP = enabledPrizes.find((p: P) => p.type === 'EMPTY');
          const withoutEmpty = total - (emptyP ? weights[emptyP.id] ?? 0 : 0);
          const rest = PPM - withoutEmpty;
          return (
            <>
              <div style={{ height: 8, borderRadius: 8, background: 'rgba(255,255,255,.08)', overflow: 'hidden', margin: '4px 0 8px' }}>
                <div style={{ width: `${Math.min(100, (total / PPM) * 100)}%`, height: '100%', background: total > PPM ? 'var(--danger, #e5484d)' : 'var(--success, #30a46c)' }} />
              </div>
              <p>
                Сумма шансов: <b className={total === PPM ? 'ok' : 'bad'}>{ppmToPct(total)}</b> из 100% · призы без «Пусто»: <b>{ppmToPct(Math.max(0, withoutEmpty))}</b> · остаток на «Пусто»: <b className={rest < 0 ? 'bad' : ''}>{ppmToPct(Math.max(0, rest))}</b>
                {total > PPM && <span className="bad"> — больше 100%, уменьшите шансы на {ppmToPct(total - PPM)}</span>}
                {total < PPM && <span className="bad"> — не хватает {ppmToPct(PPM - total)} до 100%</span>}
              </p>
              {emptyP && rest >= 0 && total !== PPM && (
                <div className="row"><Btn onClick={() => setWeights({ ...weights, [emptyP.id]: rest })}>Отдать остаток «Пусто» ({ppmToPct(rest)})</Btn></div>
              )}
            </>
          );
        })()}
        <p className="muted">Впишите шанс каждого приза в процентах: 1 = 1%, 0,01 = один раз на 10 000 прокрутов. Вместе должно получиться ровно 100%, остаток обычно отдают «Пусто». Серия, друзья и акции повышают шанс подарков, но не NFT. Премиум-колесо настраивается на вкладке «⭐ Премиум-колесо».</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Приз</th><th>Тип</th><th className="r">Шанс, %</th><th className="r">Как часто</th></tr></thead>
            <tbody>
              {enabledPrizes.filter((p: P) => regularOn.includes(p.id) || p.type === 'EMPTY' || (weights[p.id] ?? 0) > 0).map((p: P) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{TYPES.find(([t]) => t === p.type)?.[1] ?? p.type}</td>
                  <td className="r" style={{ width: 160 }}>
                    {p.type === 'NFT' ? <span className="muted">{ppmToPct(p.weightPpm ?? 0)} (раздел NFT)</span> : <input aria-label={`Шанс ${p.name}, %`} type="number" min={0} max={100} step={0.0001} inputMode="decimal" value={(weights[p.id] ?? 0) / 10_000} onChange={(e) => setWeights({ ...weights, [p.id]: Math.round(Math.min(100, Math.max(0, Number(e.target.value) || 0)) * 10_000) })} />}
                  </td>
                  <td className="r muted">{chanceOdds(weights[p.id] ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row end">
          <Btn variant="gold" disabled={busy || total !== PPM} title={total !== PPM ? 'Сумма шансов должна быть ровно 100%' : undefined} onClick={() => run(() => put('/admin/wheel/weights', { weights }), 'Шансы сохранены', ['/admin/wheel', '/admin/prizes'])}>Сохранить шансы</Btn>
        </div>
      </Card>
      )}

      <Card title="Симулятор RTP">
        <div className="grid-2">
          <NumberInput label="Прокрутов" value={simCfg.spins} onChange={(v) => setSimCfg({ ...simCfg, spins: v ?? 100_000 })} min={1000} step={1000} />
          <PercentInput label="Шанс игрока на подарок, %" value={simCfg.chancePpm} onChange={(v) => setSimCfg({ ...simCfg, chancePpm: v })} />
          <NumberInput label="Выручка за прокрут, Stars" value={simCfg.starsPerSpin} onChange={(v) => setSimCfg({ ...simCfg, starsPerSpin: v ?? 0 })} step={0.1} />
        </div>
        <div className="row">
          <Btn variant="gold" disabled={busy} onClick={async () => setSim(await run(() => post('/admin/wheel/simulate', { ...simCfg, weights })))}>Запустить</Btn>
        </div>
        {sim && (
          <>
            <div className="grid-stats" style={{ marginTop: 12 }}>
              <Stat label="Частота выигрыша" value={ppmToPct(sim.winRatePpm)} />
              <Stat label="Стоимость призов" value={`${sim.starsCostTotal.toLocaleString('ru-RU')} ★`} />
              <Stat label="RTP" value={`${sim.rtpPct}%`} sub="стоимость призов / выручка" />
            </div>
            <Table rows={sim.byPrize} rowKey={(r: P) => r.id} columns={[{ key: 'n', title: 'Приз', render: (r: P) => r.name }, { key: 'c', title: 'Выпало', align: 'right', render: (r: P) => r.count.toLocaleString('ru-RU') }, { key: 's', title: 'Stars', align: 'right', render: (r: P) => r.starsCost.toLocaleString('ru-RU') }]} />
          </>
        )}
      </Card>
    </div>
  );
}

function WheelPreview({ sectors, prizeById, premium }: { sectors: P[]; prizeById: Map<string, P>; premium?: boolean }) {
  const total = sectors.reduce((a, s) => a + Math.max(4, s.visualWeight), 0) || 1;
  let acc = 0;
  const C = 100, R = 95;
  const pt = (deg: number, r: number) => [C + r * Math.cos(((deg - 90) * Math.PI) / 180), C + r * Math.sin(((deg - 90) * Math.PI) / 180)];
  return (
    <svg viewBox="0 0 200 200" className="wheel-preview" role="img" aria-label="Предпросмотр секторов колеса" style={{ maxWidth: 360, display: 'block', margin: '0 auto' }}>
      {sectors.map((s, i) => {
        const a0 = (acc / total) * 360;
        acc += Math.max(4, s.visualWeight);
        const a1 = (acc / total) * 360;
        const [x1, y1] = pt(a0, R), [x2, y2] = pt(a1, R), [ix, iy] = pt((a0 + a1) / 2, R * 0.66);
        const p = prizeById.get(s.prizeId);
        return (
          <g key={i}>
            <path d={`M${C} ${C} L${x1} ${y1} A${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x2} ${y2} Z`} fill={p?.color ?? (i % 2 ? '#18181b' : '#202023')} stroke="rgba(0,0,0,.55)" strokeWidth={0.6} />
            {p && <image href={p.imageUrl} x={ix - 11} y={iy - 11} width={22} height={22} />}
          </g>
        );
      })}
      <circle cx={C} cy={C} r={R + 3} fill="none" stroke={premium ? '#F5A300' : '#3390EC'} strokeWidth={3} />
      <circle cx={C} cy={C} r={14} fill={premium ? '#F5A300' : '#1F74DB'} />
    </svg>
  );
}

// ================================================================ 19. Редкие призы (NFT)

const nftAttrText = (label: string, a?: { name: string; rarity: number | null } | null) =>
  a?.name ? `${label} · ${a.name}${a.rarity != null ? ` · ${String(a.rarity).replace('.', ',')}%` : ''}` : null;

function nftAttrsOf(p: P): { model?: P; backdrop?: P; symbol?: P; issued?: string } {
  try {
    return p.nftAttrsJson ? JSON.parse(p.nftAttrsJson) : { model: p.nftModel ? { name: p.nftModel } : null, backdrop: p.nftBackdrop ? { name: p.nftBackdrop } : null, symbol: p.nftSymbol ? { name: p.nftSymbol } : null };
  } catch {
    return {};
  }
}

/** Вставили ссылку t.me/nft/... → карточка с фото и характеристиками → «Добавить в призы». */
function NftByLink() {
  const { busy, run } = useAct();
  const [link, setLink] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nft, setNft] = useState<P | null>(null);
  const [w, setW] = useState<P>({ weightPpm: 1, premiumWeightPpm: 1, stock: 1, inventoryOnly: false, coinValue: 100, starCost: 0, withdrawMode: 'MANUAL' });
  const load = async () => {
    setLoading(true);
    setError(null);
    setNft(null);
    try {
      setNft(await post('/admin/nft/preview', { link }));
    } catch (e) {
      setError((e as Error)?.message || 'Не удалось загрузить NFT');
    } finally {
      setLoading(false);
    }
  };
  const attrs = nft ? [nftAttrText('Модель', nft.model), nftAttrText('Фон', nft.backdrop), nftAttrText('Символ', nft.symbol)].filter(Boolean) : [];
  return (
    <Card title="Добавить NFT по ссылке">
      <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 280px' }}>
          <Input label="Ссылка на NFT" placeholder="https://t.me/nft/PlushPepe-1" value={link} onChange={(e) => setLink(e.target.value)} hint="t.me/nft/… — сами подтянутся модель, фон, символ и иконка без фона" />
        </div>
        <Btn variant="gold" disabled={loading || !link.trim()} onClick={load}>{loading ? 'Загружаем…' : 'Загрузить'}</Btn>
      </div>
      {error && <p className="danger" role="alert">{error}</p>}
      {nft && (
        <div className="nft-preview" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12, border: '1px solid var(--gold, #F5A300)', borderRadius: 12, padding: 12 }}>
          <img src={nft.imageUrl} alt={`${nft.title} #${nft.num}`} width={160} height={160} style={{ borderRadius: 10, objectFit: 'contain', maxWidth: '100%', background: 'radial-gradient(circle at 50% 45%, #3a3a3c, #1c1c1e)' }} />
          <div style={{ flex: '1 1 220px' }}>
            <h3 style={{ margin: '0 0 6px' }}>{nft.title} #{nft.num} <Badge>NFT</Badge></h3>
            {attrs.map((t) => <div key={t as string} className="muted" style={{ fontSize: 13 }}>{t}</div>)}
            {nft.issued && <div className="muted" style={{ fontSize: 13 }}>Выпущено · {nft.issued}</div>}
            <a href={nft.sourceUrl} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>Открыть в Telegram</a>
            {nft.existingPrizeId ? (
              <p className="danger">Этот NFT уже есть в призах.</p>
            ) : (
              <>
                <Check label="Добавить как фиксированный товар в копилку (без случайного выпадения)" checked={Boolean(w.inventoryOnly)} onChange={(v) => setW({ ...w, inventoryOnly: v, stock: v ? 1 : w.stock, weightPpm: v ? 0 : w.weightPpm, premiumWeightPpm: v ? 0 : w.premiumWeightPpm })} />
                {w.inventoryOnly ? (
                  <>
                    <div className="grid-2" style={{ marginTop: 10 }}>
                      <NumberInput label="Цена за внутренние Stars" value={w.coinValue} min={0} onChange={(v) => setW({ ...w, coinValue: v ?? 0 })} />
                      <NumberInput label="Цена через Telegram Stars" value={w.starCost} min={0} onChange={(v) => setW({ ...w, starCost: v ?? 0 })} />
                      <p className="muted">Количество: 1 (конкретный NFT — уникальный экземпляр)</p>
                      <Select label="Выдача" value={w.withdrawMode} onChange={(e) => setW({ ...w, withdrawMode: e.target.value })} options={[['MANUAL', 'Вручную — админ передаёт NFT'], ['AUTO', 'Автоматически с NFT-аккаунта']]} />
                    </div>
                    <p className="muted" style={{ fontSize: 13 }}>В каталог попадёт именно этот NFT по ссылке. Случайного выбора NFT при покупке нет. Для авто-выдачи он должен находиться на подключённом подарочном аккаунте.</p>
                  </>
                ) : (
                  <>
                    <div className="grid-2" style={{ marginTop: 10 }}>
                      <PercentInput label="Шанс на обычном колесе, %" value={w.weightPpm} maxPercent={100} onChange={(v) => setW({ ...w, weightPpm: v })} />
                      <PercentInput label="Шанс на премиум-колесе, %" value={w.premiumWeightPpm} maxPercent={100} onChange={(v) => setW({ ...w, premiumWeightPpm: v })} />
                      <NumberInput label="Количество" value={w.stock} onChange={(v) => setW({ ...w, stock: v ?? 1 })} min={0} />
                    </div>
                    <p className="muted" style={{ fontSize: 13 }}>Для NFT-приза на колесе действует отдельный режим и ограничение выдачи. Для фиксированного товара используйте режим копилки.</p>
                  </>
                )}
                <div className="row end">
                  <Btn variant="gold" disabled={busy || (w.inventoryOnly && w.coinValue <= 0 && w.starCost <= 0)} onClick={async () => { const ok = await run(() => post('/admin/nft/import', { link, weightPpm: w.inventoryOnly ? 0 : (w.weightPpm ?? 0), premiumWeightPpm: w.inventoryOnly ? 0 : (w.premiumWeightPpm ?? 0), stock: w.stock ?? 1, ...(w.inventoryOnly ? { inventoryOnly: true, wheels: [], coinValue: w.coinValue ?? 0, starCost: w.starCost ?? 0, withdrawMode: w.withdrawMode } : {}) }), w.inventoryOnly ? 'Конкретный NFT добавлен в копилку' : 'NFT добавлен в призы', ['/admin/nft', '/admin/prizes', '/admin/wheel']); if (ok) { setNft(null); setLink(''); setW({ weightPpm: 1, premiumWeightPpm: 1, stock: 1, inventoryOnly: false, coinValue: 100, starCost: 0, withdrawMode: 'MANUAL' }); } }}>{w.inventoryOnly ? 'Добавить NFT в копилку' : 'Добавить в призы'}</Btn>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export function Nft() {
  const { data } = useGet<P>('/admin/nft');
  const { busy, run } = useAct();
  const [form, setForm] = useState<Record<string, P>>({});
  const [cfg, setCfg] = useState<P | null>(null);
  const [create, setCreate] = useState<P | null>(null);
  useEffect(() => {
    if (!data) return;
    setForm(Object.fromEntries(data.prizes.map((p: P) => [p.id, { weightPpm: p.weightPpm, premiumWeightPpm: p.premiumWeightPpm ?? 0, stock: p.stock, dailyLimit: p.dailyLimit, weeklyLimit: p.weeklyLimit, enabled: p.enabled, wheels: p.wheels ?? [] }])));
    setCfg(data.cfg);
  }, [data]);
  if (!data || !cfg) return <div className="skeleton" style={{ height: 200 }} />;
  return (
    <div className="stack">
      <NftByLink />
      <Modal open={Boolean(create)} title="Новый NFT-приз" onClose={() => setCreate(null)} wide>
        {create && <PrizeForm prize={create} busy={busy} onSave={async (np) => { const ok = await run(() => post('/admin/prizes', strip(np)), 'NFT добавлен на колёса', ['/admin/nft', '/admin/prizes', '/admin/wheel']); if (ok) setCreate(null); }} />}
      </Modal>
      <Card title="Ультра-редкие призы (NFT)" actions={<Btn variant="gold" onClick={() => setCreate({ ...blank, type: 'NFT', withdrawMode: 'MANUAL', name: 'NFT ', slug: `nft_${Date.now().toString(36)}`, weightPpm: 5, premiumWeightPpm: 5, stock: 1, coinValue: 0, starCost: 0, visualWeight: 8, wheels: ['REGULAR', 'PREMIUM'] })}>+ Добавить NFT</Btn>}>
        <p className="muted">Шанс от 0 до 100%. Для ультра-редких обычно 0,0001–0,0005% (≈1 из 200 000 и реже); вес берётся из «Пусто». Бонусы серии, друзей, акций и платных прокрутов на NFT не действуют. Если NFT выпал, но условия не выполнены или остаток 0 — результат заменяется на «Пусто» и пишется в журнал.</p>
        {data.prizes.map((p: P) => {
          const f = form[p.id] ?? {};
          const st = data.stats.find((s: P) => s.id === p.id) ?? {};
          const expected = data.totalSpins * (p.weightPpm / PPM);
          return (
            <div key={p.id} className="sub-item">
              <div className="sub-item-head">
                <img src={p.imageUrl} alt="" width={56} height={56} />
                <div>
                  <h3>{p.name}</h3>
                  <span className="muted" style={{ fontSize: 13 }}>Остаток: {p.stock ?? '∞'}{p.nftSlug ? ' · отправка с подарочного аккаунта, иначе вручную' : ' · вывод вручную'}</span>
                  {p.nftSlug && [nftAttrText('Модель', nftAttrsOf(p).model), nftAttrText('Фон', nftAttrsOf(p).backdrop), nftAttrText('Символ', nftAttrsOf(p).symbol)].filter(Boolean).map((t) => <div key={t as string} className="muted" style={{ fontSize: 12 }}>{t}</div>)}
                  {p.nftUrl && <a href={p.nftUrl} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>{p.nftUrl.replace(/^https:\/\//, '')}</a>}
                </div>
                {p.nftSlug && <Btn variant="ghost" disabled={busy} onClick={() => run(() => post(`/admin/nft/${p.id}/refresh`, {}), 'Данные NFT обновлены', ['/admin/nft', '/admin/prizes'])}>Обновить данные</Btn>}
              </div>
              <div className="grid-stats" style={{ margin: '10px 0' }}>
                <Stat label="Выпало сегодня / неделя" value={`${st.today} / ${st.week}`} />
                <Stat label="Выпало всего" value={st.total} sub={`ожидание ≈ ${expected.toFixed(3)}`} />
                <Stat label="Заменено на «Пусто»" value={st.downgraded} />
              </div>
              <div className="grid-2">
                <PercentInput label="Шанс на обычном колесе, %" value={f.weightPpm} maxPercent={100} onChange={(v) => setForm({ ...form, [p.id]: { ...f, weightPpm: v } })} />
                <PercentInput label="Шанс на премиум-колесе, %" value={f.premiumWeightPpm} maxPercent={100} onChange={(v) => setForm({ ...form, [p.id]: { ...f, premiumWeightPpm: v } })} />
                <NumberInput label="Остаток" value={f.stock} onChange={(v) => setForm({ ...form, [p.id]: { ...f, stock: v } })} min={0} />
                <NumberInput label="Лимит в сутки" value={f.dailyLimit} onChange={(v) => setForm({ ...form, [p.id]: { ...f, dailyLimit: v } })} min={0} />
                <NumberInput label="Лимит в неделю" value={f.weeklyLimit} onChange={(v) => setForm({ ...form, [p.id]: { ...f, weeklyLimit: v } })} min={0} />
              </div>
              <div className="row">
                <Check label="Включён" checked={f.enabled} onChange={(v) => setForm({ ...form, [p.id]: { ...f, enabled: v } })} />
                <Check label="Обычное колесо" checked={(f.wheels ?? []).includes('REGULAR')} onChange={(v) => setForm({ ...form, [p.id]: { ...f, wheels: v ? [...new Set([...(f.wheels ?? []), 'REGULAR'])] : (f.wheels ?? []).filter((w: string) => w !== 'REGULAR') } })} />
                <Check label="Премиум-колесо" checked={(f.wheels ?? []).includes('PREMIUM')} onChange={(v) => setForm({ ...form, [p.id]: { ...f, wheels: v ? [...new Set([...(f.wheels ?? []), 'PREMIUM'])] : (f.wheels ?? []).filter((w: string) => w !== 'PREMIUM') } })} />
              </div>
              <div className="row end">
                <Btn variant="gold" disabled={busy} onClick={() => run(() => put(`/admin/nft/${p.id}`, f, { confirm: `Изменить параметры «${p.name}»: шанс ${chanceText(f.weightPpm ?? 0)}` }), 'Сохранено и записано в журнал', ['/admin/nft', '/admin/wheel'])}>Сохранить</Btn>
              </div>
            </div>
          );
        })}
      </Card>
      <Card title="Условия допуска к NFT">
        <div className="grid-2">
          <NumberInput label="Мин. возраст аккаунта, дней" value={cfg.minAccountAgeDays} onChange={(v) => setCfg({ ...cfg, minAccountAgeDays: v ?? 0 })} min={0} />
          <NumberInput label="Макс. риск-скор" value={cfg.maxRiskScore} onChange={(v) => setCfg({ ...cfg, maxRiskScore: v ?? 0 })} min={0} />
          <NumberInput label="Глобальный лимит в сутки" value={cfg.dailyLimit} onChange={(v) => setCfg({ ...cfg, dailyLimit: v ?? 0 })} min={0} />
          <NumberInput label="Глобальный лимит в неделю" value={cfg.weeklyLimit} onChange={(v) => setCfg({ ...cfg, weeklyLimit: v ?? 0 })} min={0} />
        </div>
        <div className="row end">
          <Btn variant="gold" disabled={busy} onClick={() => run(() => put('/admin/settings/nft', cfg), 'Условия сохранены', ['/admin/nft'])}>Сохранить условия</Btn>
        </div>
      </Card>
      <Card title="Последние замены NFT → «Пусто»">
        <Table rows={data.downgrades} rowKey={(e: P) => e.id} columns={[{ key: 'd', title: 'Время', render: (e: P) => dt(e.createdAt) }, { key: 'u', title: 'Игрок', render: (e: P) => userLabel(e.user) }, { key: 'r', title: 'Причины', render: (e: P) => JSON.parse(e.detailsJson ?? '{}').reasons?.join(', ') }]} />
      </Card>
    </div>
  );
}
