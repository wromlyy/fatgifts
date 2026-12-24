import { useEffect, useMemo, useState } from 'react';
import { EMPTY_CONDITIONS, type GiveawayConditions, type PrizeDto } from '@fw/shared';
import { Badge, Btn, Card, Check, Icon, Input, Modal, Select, StatusBadge, Switch, Table, TextArea } from '../ui';
import { del, dt, get, post, put, upload } from '../api';
import { EmojiPanel, emojiSrc, ChatPicker, MediaPicker, RichEditor, TgInline, TgPreview, plainOf, useBotChats } from '../editor';
import { toast, useAct, useGet } from '../lib';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

interface PrizeRow { placeFrom: number; placeTo: number; prizeId: string | null; coins: number; customName: string | null; customEmojiId: string | null }
interface Draft {
  id?: string;
  title: string;
  description: string;
  mediaUrl: string | null;
  mediaType: 'IMAGE' | 'GIF' | 'VIDEO' | null;
  startsAt: string | null;
  endsAt: string | null;
  finishMode: 'DATE' | 'PARTICIPANTS' | 'MANUAL';
  maxParticipants: number | null;
  conditions: GiveawayConditions;
  prizes: PrizeRow[];
  autoAward: boolean;
  recheckOnFinish: boolean;
  pinned: boolean;
  notifyOnPublish: boolean;
  postChatIds: string[];
  postResults: boolean;
  status?: string;
  // NFT по ссылке: анимация MP4 в mediaUrl (mediaType GIF), характеристики и оригинал Lottie
  nftSlug?: string | null;
  nftNumber?: number | null;
  nftAttrsJson?: string | null;
  nftLottieUrl?: string | null;
  nftPosterUrl?: string | null;
}

const NFT_EMPTY = { nftSlug: null, nftNumber: null, nftAttrsJson: null, nftLottieUrl: null, nftPosterUrl: null };
const isMp4 = (u: string | null) => Boolean(u && /\.mp4(\?|$)/i.test(u));

/** NFT по ссылке: постер сразу, анимация дорисовывается на сервере (опрос статуса). */
function NftLinkField({ d, setD }: { d: Draft; setD: (fn: (p: Draft) => Draft) => void }) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<X>(null);
  const [err, setErr] = useState('');
  const apply = (r: X) => {
    const f = r.fields;
    setD((p) => ({ ...p, mediaUrl: f.mediaUrl, mediaType: f.mediaType, nftSlug: f.nftSlug, nftNumber: f.nftNumber, nftAttrsJson: f.nftAttrsJson, nftLottieUrl: f.nftLottieUrl, nftPosterUrl: f.nftPosterUrl }));
  };
  const load = async () => {
    setErr('');
    setBusy(true);
    try {
      let r = await post<X>('/admin/giveaways/nft-preview', { link });
      setState(r);
      apply(r);
      for (let i = 0; i < 60 && r.status === 'rendering'; i++) {
        await new Promise((res) => setTimeout(res, 2000));
        r = await get<X>(`/admin/giveaways/nft-preview/${r.key}`);
        setState(r);
        apply(r);
      }
      if (r.status === 'failed') toast('Анимацию собрать не удалось — будет картинка NFT', true);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  let attrs: X = {};
  try {
    attrs = d.nftAttrsJson ? JSON.parse(d.nftAttrsJson) : {};
  } catch {
    attrs = {};
  }
  const rows = [['Модель', attrs.model], ['Фон', attrs.backdrop], ['Символ', attrs.symbol]].filter(([, a]) => a?.name);
  return (
    <div style={{ marginTop: 12 }}>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}><Input label="NFT по ссылке" placeholder="https://t.me/nft/PlushPepe-1" value={link} onChange={(e) => setLink(e.target.value)} hint="Полная анимация NFT станет обложкой поста и уйдёт в канал как GIF" /></div>
        <Btn variant="gold" disabled={busy || link.trim().length < 3} onClick={load}>{busy ? 'Загружаем…' : 'Загрузить'}</Btn>
      </div>
      {err && <div style={{ color: 'var(--danger, #e5484d)', fontSize: 13, marginTop: 4 }}>{err}</div>}
      {d.nftSlug && (
        <div className="row" style={{ gap: 12, marginTop: 10, flexWrap: 'wrap' }}>
          {isMp4(d.mediaUrl) ? <video src={d.mediaUrl!} poster={d.nftPosterUrl ?? undefined} autoPlay loop muted playsInline style={{ width: 160, height: 160, borderRadius: 12 }} /> : d.nftPosterUrl ? <img src={d.nftPosterUrl} alt="" style={{ width: 160, height: 160, borderRadius: 12 }} /> : null}
          <div>
            <b>{attrs.title ?? d.nftSlug} #{d.nftNumber}</b>
            {state?.status === 'rendering' && <div className="muted" style={{ fontSize: 13 }}>Собираем анимацию…</div>}
            {rows.map(([label, a]: X) => <div key={label} className="muted" style={{ fontSize: 12 }}>{label} · {a.name}{a.rarity != null ? ` · ${String(a.rarity).replace('.', ',')}%` : ''}</div>)}
            <Btn className="btn-sm" variant="danger" style={{ marginTop: 8 }} onClick={() => { setState(null); setD((p) => ({ ...p, ...NFT_EMPTY, ...(p.mediaUrl?.startsWith('/uploads/nft/') ? { mediaUrl: null, mediaType: null } : {}) })); }}>Убрать NFT</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const local = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
const iso = (v: string) => (v ? new Date(v).toISOString() : null);
const plus = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

const emptyDraft = (): Draft => ({
  title: '',
  description: '',
  mediaUrl: null,
  mediaType: null,
  startsAt: null,
  endsAt: plus(7),
  finishMode: 'DATE',
  maxParticipants: null,
  conditions: { ...EMPTY_CONDITIONS, channels: [] },
  prizes: [{ placeFrom: 1, placeTo: 1, prizeId: null, coins: 0, customName: '', customEmojiId: null }],
  autoAward: true,
  recheckOnFinish: true,
  pinned: false,
  notifyOnPublish: true,
  postChatIds: [],
  postResults: true,
});

/** Розыгрыши: список, конструктор с живым предпросмотром, итоги. */
export function Giveaways() {
  const { data } = useGet<X[]>('/admin/giveaways');
  const { data: prizes } = useGet<X>('/admin/prizes');
  const [editing, setEditing] = useState<Draft | null>(null);
  const [view, setView] = useState<string | null>(null);
  const [postFor, setPostFor] = useState<X | null>(null);
  const bot = useGet<{ enabled: boolean; username: string | null; inline: boolean }>('/admin/bot-info').data;
  const copyInline = async (g: X) => {
    const text = `@${bot?.username ?? 'bot'} gw_${g.id}`;
    try {
      await navigator.clipboard.writeText(text);
      toast(`Скопировано: ${text} — вставьте в поле сообщения канала и выберите пост`);
    } catch {
      toast(text);
    }
  };
  const { busy, run } = useAct();
  const inv = ['/admin/giveaways', '/admin/badges'];
  const catalog: PrizeDto[] = (prizes?.prizes ?? []).filter((p: X) => ['REAL', 'VIRTUAL', 'NFT'].includes(p.type));

  const edit = async (id: string) => {
    const g = await get<X>(`/admin/giveaways/${id}`);
    setEditing({
      id: g.id, title: g.title, description: g.description, mediaUrl: g.mediaUrl, mediaType: g.mediaType, startsAt: g.startsAt, endsAt: g.endsAt,
      nftSlug: g.nftSlug ?? null, nftNumber: g.nftNumber ?? null, nftAttrsJson: g.nftAttrsJson ?? null, nftLottieUrl: g.nftLottieUrl ?? null, nftPosterUrl: g.nftPosterUrl ?? null,
      finishMode: g.finishMode, maxParticipants: g.maxParticipants, conditions: g.conditions, prizes: g.prizeRows,
      autoAward: g.autoAward, recheckOnFinish: g.recheckOnFinish, pinned: g.pinned, notifyOnPublish: g.notifyOnPublish, postChatIds: g.postChatIds ?? [], postResults: g.postResults ?? true, status: g.status,
    });
  };

  return (
    <div className="stack">
      <Card title="Пост в канал с премиум-эмодзи">
        <p className="muted" style={{ margin: 0 }}>
          В канале начните писать <b className="mono">@{bot?.username ?? 'ваш_бот'}</b> — появится список розыгрышей и рассылок. Выберите нужный: пост уйдёт от вашего имени, с премиум-эмодзи и кнопками. Ещё проще — в боте: /admin → Розыгрыши → «Опубликовать в канал».
          {bot && !bot.inline && <b className="bad"> Инлайн-режим выключен: в @BotFather → /setinline → выберите бота и введите подсказку, например «Розыгрыш…».</b>}
        </p>
      </Card>
      <Card
        title={`Розыгрыши${data ? ` · ${data.length}` : ''}`}
        actions={<Btn variant="gold" onClick={() => setEditing(emptyDraft())}><Icon name="plus" size={16} />Новый розыгрыш</Btn>}
      >
        <Table
          rows={data}
          rowKey={(g: X) => g.id}
          empty="Розыгрышей пока нет — создайте первый"
          columns={[
            {
              key: 't',
              title: 'Название',
              render: (g: X) => (
                <span className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                  {g.nftPosterUrl ? <img src={g.nftPosterUrl} alt="" className="gift-thumb" /> : g.mediaUrl && g.mediaType !== 'VIDEO' && !isMp4(g.mediaUrl) ? <img src={g.mediaUrl} alt="" className="gift-thumb" /> : g.prizes[0]?.prize ? <img src={g.prizes[0].prize.imageUrl} alt="" className="gift-thumb" /> : <span className="gift-thumb" />}
                  <b><TgInline html={g.title} /></b>
                </span>
              ),
            },
            { key: 's', title: 'Статус', render: (g: X) => <StatusBadge status={g.status} /> },
            { key: 'p', title: 'Участники', align: 'right', render: (g: X) => g.entriesCount },
            { key: 'c', title: 'Условия', render: (g: X) => <ConditionChips c={g.conditions} /> },
            { key: 'e', title: 'Итоги', render: (g: X) => (g.finishMode === 'DATE' ? dt(g.endsAt) : g.finishMode === 'PARTICIPANTS' ? `при ${g.maxParticipants}` : 'вручную') },
            {
              key: 'a',
              title: '',
              render: (g: X) => (
                <span className="row" style={{ flexWrap: 'nowrap' }}>
                  {g.status === 'DRAFT' && <Btn className="btn-sm" variant="gold" disabled={busy} onClick={() => run(() => post(`/admin/giveaways/${g.id}/publish`), 'Опубликован', inv)}>Опубликовать</Btn>}
                  {g.status === 'ACTIVE' && <Btn className="btn-sm" disabled={busy} onClick={() => run(() => post(`/admin/giveaways/${g.id}/finish`), 'Итоги подведены', inv)}>Итоги</Btn>}
                  {g.status === 'FINISHED' && <Btn className="btn-sm" disabled={busy} onClick={() => run(() => post(`/admin/giveaways/${g.id}/award`), 'Призы выданы', inv)}>Выдать</Btn>}
                  {['ACTIVE', 'FINISHED', 'SCHEDULED'].includes(g.status) && <Btn className="btn-sm" variant="tint" onClick={() => copyInline(g)} title="Скопировать команду для канала">@ Инлайн</Btn>}
                  {['ACTIVE', 'FINISHED'].includes(g.status) && <Btn className="btn-sm" disabled={busy} onClick={() => setPostFor(g)}>От бота</Btn>}
                  <Btn className="btn-sm" onClick={() => setView(g.id)}>Участники</Btn>
                  {g.status !== 'FINISHED' && g.status !== 'CANCELLED' && <Btn className="btn-sm" onClick={() => edit(g.id)}>Изменить</Btn>}
                  {g.status === 'ACTIVE' && (
                    <Btn className="btn-sm" variant="danger" disabled={busy} onClick={() => run(() => post(`/admin/giveaways/${g.id}/cancel`, {}, { confirm: `Отменить «${plainOf(g.title)}»? Взносы вернутся участникам звёздами.` }), 'Отменён', inv)}>Отменить</Btn>
                  )}
                  {(g.status === 'DRAFT' || g.status === 'CANCELLED') && (
                    <Btn className="btn-sm" variant="danger" disabled={busy} onClick={() => run(() => del(`/admin/giveaways/${g.id}`), 'Удалён', inv)} aria-label="Удалить"><Icon name="trash" size={15} /></Btn>
                  )}
                </span>
              ),
            },
          ]}
        />
      </Card>

      {editing && <Editor draft={editing} catalog={catalog} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
      <Modal open={Boolean(postFor)} title={postFor ? `Пост в канал: ${plainOf(postFor.title)}` : ''} onClose={() => setPostFor(null)}>
        {postFor && <PostToChannel g={postFor} onDone={() => setPostFor(null)} />}
      </Modal>
      <Modal open={Boolean(view)} title="Розыгрыш" onClose={() => setView(null)} wide>
        {view && <Detail id={view} />}
      </Modal>
    </div>
  );
}

function ConditionChips({ c }: { c: GiveawayConditions }) {
  return (
    <span className="conds" style={{ marginTop: 0 }}>
      {c.fee ? <span className="cond cond-fee">★ {c.fee.amount}{c.fee.currency === 'COINS' ? ' зв.' : ''}</span> : <span className="cond cond-free">Бесплатно</span>}
      {c.channels.length > 0 && <span className="cond cond-sub">{c.channels.length === 1 ? c.channels[0].chatId : `${c.channels.length} канала`}</span>}
      {c.inviteFriends > 0 && <span className="cond cond-ref">{c.inviteFriends} друга</span>}
      {c.spins > 0 && <span className="cond">{c.spins} прокрутов</span>}
    </span>
  );
}

// ================================================================ Конструктор

function Editor({ draft, catalog, onClose, onSaved }: { draft: Draft; catalog: PrizeDto[]; onClose(): void; onSaved(): void }) {
  const [d, setD] = useState<Draft>(draft);
  const { busy, run } = useAct();
  const [channel, setChannel] = useState('');
  const [subOn, setSubOn] = useState(draft.conditions.channels.length > 0);
  const [pre, setPre] = useState<X>(null);
  const live = d.status === 'ACTIVE';
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  const setC = <K extends keyof GiveawayConditions>(k: K, v: GiveawayConditions[K]) => setD((p) => ({ ...p, conditions: { ...p.conditions, [k]: v } }));
  const winners = useMemo(() => d.prizes.reduce((max, p) => Math.max(max, p.placeTo), 0), [d.prizes]);
  const fund = useMemo(() => d.prizes.reduce((sum, p) => sum + (p.placeTo - p.placeFrom + 1) * (p.coins || catalog.find((c) => c.id === p.prizeId)?.coinValue || 0), 0), [d.prizes, catalog]);

  // Проверка каналов: может ли бот видеть подписки.
  useEffect(() => {
    if (!d.conditions.channels.length) {
      setPre(null);
      return;
    }
    let dead = false;
    post<X>('/admin/giveaways/preflight', { conditions: d.conditions })
      .then((r) => !dead && setPre(r))
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [JSON.stringify(d.conditions.channels)]); // eslint-disable-line react-hooks/exhaustive-deps

  const body = () => ({
    title: d.title.trim(),
    description: d.description,
    mediaUrl: d.mediaUrl,
    mediaType: d.mediaType,
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    finishMode: d.finishMode,
    maxParticipants: d.maxParticipants,
    conditions: d.conditions,
    prizes: d.prizes,
    autoAward: d.autoAward,
    recheckOnFinish: d.recheckOnFinish,
    pinned: d.pinned,
    notifyOnPublish: d.notifyOnPublish,
    postChatIds: d.postChatIds,
    postResults: d.postResults,
    nftSlug: d.nftSlug ?? null,
    nftNumber: d.nftSlug ? d.nftNumber ?? null : null,
    nftAttrsJson: d.nftSlug ? d.nftAttrsJson ?? null : null,
    nftLottieUrl: d.nftSlug ? d.nftLottieUrl ?? null : null,
    nftPosterUrl: d.nftSlug ? d.nftPosterUrl ?? null : null,
  });

  const save = async (publish: boolean) => {
    if (subOn && !d.conditions.channels.length) return toast('Выберите хотя бы один канал для обязательной подписки', true);
    const saved = await run(() => (d.id ? put<X>(`/admin/giveaways/${d.id}`, body()) : post<X>('/admin/giveaways', body())), publish ? undefined : 'Сохранено', ['/admin/giveaways']);
    if (!saved) return;
    if (publish) {
      const r = await run(() => post<X>(`/admin/giveaways/${saved.id}/publish`), 'Розыгрыш опубликован', ['/admin/giveaways', '/admin/badges']);
      if (!r) {
        setD((p) => ({ ...p, id: saved.id }));
        return;
      }
      if (r.notified) toast(`Анонс отправляется ${r.notified} игрокам`);
    }
    onSaved();
  };

  const pickFile = async (file: File) => {
    const kind = file.type === 'image/gif' ? 'GIF' : file.type.startsWith('video/') ? 'VIDEO' : 'IMAGE';
    const url = await run(() => upload(file, 'giveaways'), 'Файл загружен');
    if (url) setD((p) => ({ ...p, mediaUrl: url, mediaType: kind }));
  };

  const [emojiRow, setEmojiRow] = useState<number | null>(null);
  const addPrize = () => setD((p) => ({ ...p, prizes: [...p.prizes, { placeFrom: winners + 1, placeTo: winners + 1, prizeId: null, coins: 0, customName: '', customEmojiId: null }] }));
  const chats = useBotChats().data ?? [];
  const setPrize = (i: number, patch: Partial<PrizeRow>) => setD((p) => ({ ...p, prizes: p.prizes.map((row, k) => (k === i ? { ...row, ...patch } : row)) }));

  return (
    <Modal open title={d.id ? 'Редактирование розыгрыша' : 'Новый розыгрыш'} onClose={onClose} wide>
      <div className="editor">
        {/* ---- колонка 1: обложка, текст, призы */}
        <div>
          <section className="fcard">
            <h3><span className="n">1</span>Обложка и текст</h3>
            <div className="dropzone">
              <div className="prev">
                {d.mediaUrl ? (
                  d.mediaType === 'VIDEO' || isMp4(d.mediaUrl) ? <video src={d.mediaUrl} poster={d.nftPosterUrl ?? undefined} muted loop autoPlay playsInline /> : <img src={d.mediaUrl} alt="" />
                ) : (
                  <Icon name="image" size={28} />
                )}
              </div>
              <div>
                <b>{d.mediaUrl ? d.mediaType : 'Файл не выбран'}</b>
                <div className="muted" style={{ fontSize: 12, margin: '2px 0 8px' }}>Картинка, GIF или видео · до 20 МБ</div>
                <div className="row">
                  <label className="btn btn-sm">
                    <Icon name="upload" size={15} />{d.mediaUrl ? 'Заменить' : 'Загрузить'}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && pickFile(e.target.files[0])} />
                  </label>
                  {d.mediaUrl && <Btn className="btn-sm" variant="danger" onClick={() => setD((p) => ({ ...p, mediaUrl: null, mediaType: null }))} aria-label="Убрать обложку"><Icon name="trash" size={15} /></Btn>}
                </div>
              </div>
            </div>
            <div className="types"><span>JPG</span><span>PNG</span><span>WebP</span><span>GIF</span><span>MP4</span><span>WebM</span></div>
            <NftLinkField d={d} setD={setD} />
            <div style={{ marginTop: 12 }}>
              <RichEditor label="Заголовок" value={d.title} onChange={(v) => set('title', v)} limit={null} minHeight={40} singleLine placeholder="🎁 Неделя роз: 10 роз и букет" />
              <RichEditor label="Описание" value={d.description} onChange={(v) => set('description', v)} limit={null} placeholder="Разыгрываем подарки Telegram! Подробности…" />
            </div>
          </section>

          <section className="fcard">
            <h3><span className="n">2</span>Призы<small>фонд ≈ {fund} ★ · {winners} победителей</small></h3>
            <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>Приз — любое название (iPhone, NFT-гифт, Telegram Premium…) или подарок из каталога: начните писать и выберите из подсказок. Подарки из каталога и звёзды выдаются сами, остальное — вы вручную (бот пришлёт список победителей).</p>
            <datalist id="gw-catalog">{catalog.map((p) => <option key={p.id} value={p.name}>подарок Telegram · ★ {p.coinValue}</option>)}</datalist>
            <div className="prz-head"><span>Места с</span><span>по</span><span>Приз</span><span>+ Звёзды</span><span /></div>
            {d.prizes.map((row, i) => (
              <div className="prz" key={i}>
                <input type="number" min={1} value={row.placeFrom} aria-label="Место с" onChange={(e) => setPrize(i, { placeFrom: Number(e.target.value) || 1 })} />
                <input type="number" min={row.placeFrom} value={row.placeTo} aria-label="Место по" onChange={(e) => setPrize(i, { placeTo: Number(e.target.value) || row.placeFrom })} />
                <span style={{ position: 'relative' }}>
                  <input
                    list="gw-catalog"
                    value={row.prizeId ? catalog.find((c) => c.id === row.prizeId)?.name ?? '' : row.customName ?? ''}
                    placeholder="Название приза"
                    aria-label="Приз"
                    onChange={(e) => {
                      const v = e.target.value;
                      const hit = catalog.find((c) => c.name.toLowerCase() === v.trim().toLowerCase());
                      setPrize(i, hit ? { prizeId: hit.id, customName: null } : { prizeId: null, customName: v });
                    }}
                    style={{ paddingRight: row.prizeId ? 70 : undefined }}
                  />
                  {row.prizeId && <span className="badge badge-ok" style={{ position: 'absolute', right: 6, top: 9 }}>каталог</span>}
                </span>
                <input type="number" min={0} value={row.coins} aria-label="Звёзды" onChange={(e) => setPrize(i, { coins: Number(e.target.value) || 0 })} />
                <Btn className="btn-sm" variant="ghost" aria-label="Удалить приз" disabled={d.prizes.length === 1} onClick={() => { setEmojiRow(null); setD((p) => ({ ...p, prizes: p.prizes.filter((_, k) => k !== i) })); }}><Icon name="trash" size={15} /></Btn>
                <div className="row" style={{ gridColumn: '1 / -1' }}>
                  <Btn className="btn-sm" aria-expanded={emojiRow === i} onClick={() => setEmojiRow(emojiRow === i ? null : i)}>
                    {row.customEmojiId && <img src={emojiSrc(row.customEmojiId)} alt="" width={24} height={24} />}
                    {row.customEmojiId ? 'Изменить эмодзи' : '+ Премиум-эмодзи'}
                  </Btn>
                  {row.customEmojiId && <Btn className="btn-sm" variant="ghost" onClick={() => { setPrize(i, { customEmojiId: null }); setEmojiRow(null); }}>Убрать эмодзи</Btn>}
                </div>
                {emojiRow === i && <div style={{ gridColumn: '1 / -1', minWidth: 0 }}>
                  <EmojiPanel premiumOnly onPick={({ id }) => {
                    if (id) setPrize(i, { customEmojiId: id });
                    setEmojiRow(null);
                  }} />
                </div>}
              </div>
            ))}
            <div className="row" style={{ marginTop: 10 }}>
              <Btn className="btn-sm" onClick={addPrize}><Icon name="plus" size={15} />Добавить место</Btn>
              <span className="muted" style={{ fontSize: 12 }}>Места должны идти подряд: 1, затем 2–4, затем 5–14…</span>
            </div>
          </section>
        </div>

        {/* ---- колонка 2: условия и итоги */}
        <div>
          <section className="fcard">
            <h3><span className="n">3</span>Условия участия</h3>
            <div className={`rule${d.conditions.fee ? ' on' : ''}`}>
              <span className="badge badge-gold" style={{ width: 34, height: 34, borderRadius: 9, justifyContent: 'center' }}><Icon name="star" size={16} fill /></span>
              <div>
                <div className="t">Взнос за участие</div>
                <div className="s">{d.conditions.fee ? 'Списывается при вступлении' : 'Выключено — участие бесплатное'}{live ? ' · после старта менять нельзя' : ''}</div>
                <div className="ext">
                  <input type="number" min={1} value={d.conditions.fee?.amount ?? 25} disabled={live} aria-label="Размер взноса" onChange={(e) => setC('fee', { amount: Number(e.target.value) || 1, currency: d.conditions.fee?.currency ?? 'XTR' })} />
                  <select value={d.conditions.fee?.currency ?? 'XTR'} disabled={live} aria-label="Чем платить" onChange={(e) => setC('fee', { amount: d.conditions.fee?.amount ?? 25, currency: e.target.value as 'XTR' | 'COINS' })} style={{ width: 180 }}>
                    <option value="XTR">Telegram Stars</option>
                    <option value="COINS">звёзды с баланса</option>
                  </select>
                </div>
              </div>
              <Switch label="Взнос за участие" checked={Boolean(d.conditions.fee)} onChange={(v) => !live && setC('fee', v ? { amount: 25, currency: 'XTR' } : null)} />
            </div>

            <div className={`rule${subOn ? ' on' : ''}`}>
              <span className="badge badge-ice" style={{ width: 34, height: 34, borderRadius: 9, justifyContent: 'center' }}><Icon name="megaphone" size={16} /></span>
              <div>
                <div className="t">Обязательная подписка перед участием</div>
                <div className="s">{subOn ? 'Отметьте каналы — без подписки участвовать нельзя' : 'Выключено'}</div>
                <div className="ext" style={{ display: subOn ? 'grid' : 'none', gap: 8 }}>
                  <div className="row">
                    {chats.filter((c: X) => c.type !== 'private').map((c: X) => {
                      const key = c.username ? `@${c.username}` : c.chatId;
                      const on = d.conditions.channels.some((x) => x.chatId === key);
                      const admin = c.botStatus === 'administrator';
                      return (
                        <button
                          key={c.chatId}
                          type="button"
                          className="opt2 chat-opt"
                          aria-pressed={on}
                          disabled={!admin}
                          title={admin ? undefined : 'Бот не админ этого канала — подписку не проверить'}
                          onClick={() => setC('channels', on ? d.conditions.channels.filter((x) => x.chatId !== key) : [...d.conditions.channels, { chatId: key, title: c.title, link: c.username ? `https://t.me/${c.username}` : c.inviteLink ?? null }])}
                        >
                          {on ? '✓ ' : ''}{c.title}
                          <small>{c.username ? `@${c.username}` : 'закрытый канал'}{admin ? '' : ' · бот не админ'}</small>
                        </button>
                      );
                    })}
                    {d.conditions.channels.filter((x) => !chats.some((c: X) => (c.username ? `@${c.username}` : c.chatId) === x.chatId)).map((x) => (
                      <span className="chipx" key={x.chatId}>
                        {x.chatId}
                        {pre?.channels?.find((y: X) => y.chatId === x.chatId && !y.ok) && <Icon name="info" size={13} />}
                        <button type="button" aria-label={`Убрать ${x.chatId}`} onClick={() => setC('channels', d.conditions.channels.filter((y) => y.chatId !== x.chatId))}>×</button>
                      </span>
                    ))}
                  </div>
                  <form
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const id = channel.startsWith('@') || channel.startsWith('-100') ? channel : `@${channel.replace(/^https?:\/\/t\.me\//, '')}`;
                      if (!/^(@[A-Za-z0-9_]{4,64}|-100\d{5,20})$/.test(id)) return toast('Канал: @username, t.me/username или -100…', true);
                      if (!d.conditions.channels.some((c) => c.chatId === id)) setC('channels', [...d.conditions.channels, { chatId: id, title: id, link: id.startsWith('@') ? `https://t.me/${id.slice(1)}` : null }]);
                      setChannel('');
                    }}
                  >
                    <input value={channel} placeholder="@channel или t.me/channel" aria-label="Добавить канал" style={{ flex: 1, minWidth: 160 }} onChange={(e) => setChannel(e.target.value.trim())} />
                    <Btn className="btn-sm" type="submit" disabled={channel.length < 3}><Icon name="plus" size={14} />Добавить</Btn>
                  </form>
                  {!chats.length && <span className="muted" style={{ fontSize: 12 }}>Добавьте бота администратором в канал — канал появится здесь сам, и подписка будет проверяться точно.</span>}
                  {pre?.channels?.some((x: X) => !x.ok) && <div className="bad" style={{ fontSize: 12 }}>Бот не админ в: {pre.channels.filter((x: X) => !x.ok).map((x: X) => x.chatId).join(', ')} — подписку там не проверить</div>}
                </div>
              </div>
              <Switch label="Обязательная подписка" checked={subOn} onChange={(v) => { setSubOn(v); if (!v) setC('channels', []); }} />
            </div>

            <div className={`rule${d.conditions.inviteFriends ? ' on' : ''}`}>
              <span className="badge badge-ok" style={{ width: 34, height: 34, borderRadius: 9, justifyContent: 'center' }}><Icon name="users" size={16} /></span>
              <div>
                <div className="t">Пригласить друзей</div>
                <div className="s">Друг должен пройти проверку и крутнуть колесо</div>
                <div className="ext"><input type="number" min={1} value={d.conditions.inviteFriends || 1} aria-label="Сколько друзей" onChange={(e) => setC('inviteFriends', Number(e.target.value) || 1)} /><span className="muted">друзей</span></div>
              </div>
              <Switch label="Пригласить друзей" checked={d.conditions.inviteFriends > 0} onChange={(v) => setC('inviteFriends', v ? 1 : 0)} />
            </div>

            <div className={`rule${d.conditions.spins ? ' on' : ''}`}>
              <span className="badge badge-ice" style={{ width: 34, height: 34, borderRadius: 9, justifyContent: 'center' }}><Icon name="wheel" size={16} /></span>
              <div>
                <div className="t">Сделать прокруты</div>
                <div className="s">За время розыгрыша</div>
                <div className="ext"><input type="number" min={1} value={d.conditions.spins || 10} aria-label="Сколько прокрутов" onChange={(e) => setC('spins', Number(e.target.value) || 1)} /><span className="muted">прокрутов</span></div>
              </div>
              <Switch label="Сделать прокруты" checked={d.conditions.spins > 0} onChange={(v) => setC('spins', v ? 10 : 0)} />
            </div>

            <div className={`rule${d.conditions.captcha || d.conditions.minAgeDays ? ' on' : ''}`}>
              <span className="badge badge-ok" style={{ width: 34, height: 34, borderRadius: 9, justifyContent: 'center' }}><Icon name="shield" size={16} /></span>
              <div>
                <div className="t">Защита от ботов</div>
                <div className="s">Пройденная капча и минимальный стаж аккаунта</div>
                <div className="ext"><input type="number" min={0} value={d.conditions.minAgeDays} aria-label="Минимум дней в игре" onChange={(e) => setC('minAgeDays', Number(e.target.value) || 0)} /><span className="muted">дней в игре</span></div>
              </div>
              <Switch label="Защита от ботов" checked={d.conditions.captcha} onChange={(v) => setC('captcha', v)} />
            </div>
          </section>

          <section className="fcard">
            <h3><span className="n">4</span>Итоги</h3>
            <div className="opts2" role="group" aria-label="Когда подводить итоги">
              {([['DATE', 'По дате', 'в указанное время'], ['PARTICIPANTS', 'По числу', 'при N участниках'], ['MANUAL', 'Вручную', 'кнопкой']] as const).map(([v, t, s]) => (
                <button key={v} type="button" className="opt2" aria-pressed={d.finishMode === v} onClick={() => set('finishMode', v)}>
                  {t}
                  <small>{s}</small>
                </button>
              ))}
            </div>
            <div className="grid-2" style={{ marginTop: 12 }}>
              <Input label="Старт (пусто — сразу)" type="datetime-local" value={local(d.startsAt)} onChange={(e) => set('startsAt', iso(e.target.value))} />
              {d.finishMode === 'DATE' ? (
                <Input label="Окончание" type="datetime-local" value={local(d.endsAt)} onChange={(e) => set('endsAt', iso(e.target.value))} />
              ) : d.finishMode === 'PARTICIPANTS' ? (
                <Input label="Участников для итогов" type="number" value={String(d.maxParticipants ?? 100)} onChange={(e) => set('maxParticipants', Number(e.target.value) || 1)} />
              ) : (
                <div className="field"><label>Итоги</label><p className="muted" style={{ margin: 0 }}>Нажмёте «Итоги» в списке</p></div>
              )}
            </div>
            <Check label="Выдать призы автоматически" checked={d.autoAward} onChange={(v) => set('autoAward', v)} />
            <Check label="Перепроверить подписку перед выдачей" checked={d.recheckOnFinish} onChange={(v) => set('recheckOnFinish', v)} />
            <Check label="Закрепить первым в списке" checked={d.pinned} onChange={(v) => set('pinned', v)} />
          </section>

          <section className="fcard">
            <h3><span className="n">5</span>Публикация</h3>
            <Check label="Разослать анонс в личку всем игрокам (от бота)" checked={d.notifyOnPublish} onChange={(v) => set('notifyOnPublish', v)} />
            <ChatPicker label="Пост в каналы (с кнопкой «Участвовать»)" value={d.postChatIds} onChange={(v) => set('postChatIds', v)} chats={chats} />
            <Check label="Итоги тоже отправить в эти каналы (кнопка «Проверить результаты»)" checked={d.postResults} onChange={(v) => set('postResults', v)} />
          </section>
        </div>

        {/* ---- колонка 3: превью и публикация */}
        <div>
          <section className="fcard">
            <h3>Так увидит игрок</h3>
            <div className="prev-phone">
              <div className="gw-prev">
                <div className="media">
                  {d.mediaUrl ? (d.mediaType === 'VIDEO' ? <video src={d.mediaUrl} muted loop autoPlay playsInline /> : <img src={d.mediaUrl} alt="" />) : d.prizes[0]?.customEmojiId ? <img src={emojiSrc(d.prizes[0].customEmojiId)} alt="" style={{ position: 'static', width: 86, height: 86 }} /> : d.prizes[0]?.prizeId ? <img src={catalog.find((c) => c.id === d.prizes[0].prizeId)?.imageUrl} alt="" style={{ position: 'static', width: 86, height: 86, objectFit: 'contain' }} /> : <Icon name="trophy" size={48} />}
                </div>
                <div className="body">
                  <h4>{d.title ? <TgInline html={d.title} /> : 'Без названия'}</h4>
                  <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{winners} победителей · фонд ≈ {fund} ★</div>
                  <ConditionChips c={d.conditions} />
                </div>
              </div>
            </div>
          </section>
          <section className="fcard">
            <h3>Пост в канале и в личке</h3>
            <p className="muted" style={{ fontSize: 12, margin: '0 0 8px' }}>В пост уходит только заголовок и описание — ровно как вы написали.</p>
            <TgPreview
              html={`<b>${d.title || 'Без названия'}</b>${d.description ? `\n\n${d.description}` : ''}`}
              mediaUrl={d.mediaUrl}
              mediaType={d.mediaType === 'GIF' ? 'ANIMATION' : d.mediaType}
              buttons={[[{ text: 'Участвовать', url: 'https://t.me' }]]}
              channel={d.postChatIds[0] ? chats.find((c: X) => (c.username ? `@${c.username}` : c.chatId) === d.postChatIds[0])?.title : undefined}
            />
          </section>
          <section className="fcard">
            <h3>Перед публикацией</h3>
            <div className="checklist">
              <div><Icon name={d.title.trim().length >= 2 ? 'check' : 'info'} size={16} className={d.title.trim().length >= 2 ? 'ok' : 'gold'} />{d.title.trim().length >= 2 ? 'Заголовок заполнен' : 'Укажите заголовок'}</div>
              <div><Icon name={d.mediaUrl ? 'check' : 'info'} size={16} className={d.mediaUrl ? 'ok' : 'gold'} />{d.mediaUrl ? 'Обложка загружена' : 'Обложки нет — покажем картинку приза'}</div>
              <div><Icon name="check" size={16} className="ok" />{d.prizes.length} {d.prizes.length === 1 ? 'строка призов' : 'строк призов'}, {winners} победителей</div>
              {d.conditions.channels.length > 0 && <div><Icon name={pre && !pre.channels?.some((x: X) => !x.ok) ? 'check' : 'info'} size={16} className={pre && !pre.channels?.some((x: X) => !x.ok) ? 'ok' : 'gold'} />Проверка подписки на каналы</div>}
              {d.conditions.fee?.currency === 'XTR' && <div><Icon name="info" size={16} className="gold" />Взнос в Stars: при отмене вернём звёздами</div>}
                {d.prizes.some((p) => !p.prizeId && p.customName) && <div><Icon name="info" size={16} className="gold" />Призы «по названию» выдаёте вы — бот пришлёт список победителей</div>}
                {d.postChatIds.length > 0 && <div><Icon name="check" size={16} className="ok" />Пост в {d.postChatIds.length} {d.postChatIds.length === 1 ? 'канал' : 'канала'}{d.postResults ? ', итоги туда же' : ''}</div>}
            </div>
          </section>
          <div className="row end" style={{ marginTop: 12 }}>
            <Btn onClick={onClose}>Отмена</Btn>
            <Btn disabled={busy} onClick={() => save(false)}>Сохранить черновик</Btn>
            {d.status !== 'ACTIVE' && <Btn variant="gold" disabled={busy} onClick={() => save(true)}><Icon name="check" size={16} />Опубликовать</Btn>}
            {d.status === 'ACTIVE' && <Btn variant="gold" disabled={busy} onClick={() => save(false)}>Сохранить</Btn>}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Отправить в каналы анонс (с «Участвовать») или итоги (с «Проверить результаты»). */
function PostToChannel({ g, onDone }: { g: X; onDone(): void }) {
  const chats = useBotChats().data ?? [];
  const [ids, setIds] = useState<string[]>([]);
  const [kind, setKind] = useState<'announce' | 'results'>(g.status === 'FINISHED' ? 'results' : 'announce');
  const { busy, run } = useAct();
  return (
    <div>
      <div className="opts2" role="group" aria-label="Что отправить" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <button type="button" className="opt2" aria-pressed={kind === 'announce'} onClick={() => setKind('announce')}>Анонс<small>кнопка «Участвовать»</small></button>
        <button type="button" className="opt2" aria-pressed={kind === 'results'} disabled={g.status !== 'FINISHED'} onClick={() => setKind('results')}>Итоги<small>кнопка «Проверить результаты»</small></button>
      </div>
      <div style={{ marginTop: 12 }}><ChatPicker label="Каналы" value={ids} onChange={setIds} chats={chats} /></div>
      <div className="row end">
        <Btn onClick={onDone}>Отмена</Btn>
        <Btn variant="gold" disabled={busy || !ids.length} onClick={() => run(async () => {
          const r: X[] = await post(`/admin/giveaways/${g.id}/post`, { kind, chatIds: ids });
          const bad = r.filter((x) => !x.ok);
          if (bad.length) throw new Error(`Не отправлено: ${bad.map((x) => `${x.chatId} — ${x.error}`).join('; ')}`);
          if (r.some((x) => x.customEmojiDropped)) toast('Опубликовано. Премиум-эмодзи заменены обычными: у бота нет юзернейма с Fragment');
        }, 'Опубликовано', ['/admin/giveaways']).then(onDone)}>Отправить</Btn>
      </div>
    </div>
  );
}

// ================================================================ Участники и итоги

function Detail({ id }: { id: string }) {
  const { data: g } = useGet<X>(`/admin/giveaways/${id}`);
  if (!g) return <div className="skeleton" style={{ height: 200 }} />;
  return (
    <div className="stack">
      <div className="grid-stats">
        <div className="stat"><div className="stat-v">{g.entriesCount}</div><div className="stat-l">участников</div></div>
        <div className="stat"><div className="stat-v">{g.winnersCount}</div><div className="stat-l">победителей</div></div>
        <div className="stat"><div className="stat-v">{g.feesTotal}</div><div className="stat-l">собрано взносов</div></div>
        <div className="stat"><div className="stat-v"><StatusBadge status={g.status} /></div><div className="stat-l">{g.finishedAt ? dt(g.finishedAt) : dt(g.endsAt)}</div></div>
      </div>
      {g.seedHash && (
        <Card title="Честный выбор">
          <p className="mono">sha256 ключа (опубликован до старта): {g.seedHash}</p>
          {g.seed ? <p className="mono">ключ: {g.seed}</p> : <p className="muted">Ключ раскроется после итогов.</p>}
        </Card>
      )}
      {g.winners.length > 0 && (
        <Card title="Победители">
          <Table
            rows={g.winners}
            rowKey={(w: X) => String(w.place)}
            columns={[
              { key: 'p', title: 'Место', render: (w: X) => <span className={`place place-${Math.min(w.place, 3)}`}>{w.place}</span> },
              { key: 'u', title: 'Игрок', render: (w: X) => w.maskedName },
              { key: 'pr', title: 'Приз', render: (w: X) => (w.prize ? w.prize.name : `${w.coins} звёзд`) },
            ]}
          />
        </Card>
      )}
      <Card title={`Участники · ${g.entries.length}`}>
        <Table
          rows={g.entries}
          rowKey={(e: X) => String(e.ticket)}
          columns={[
            { key: 't', title: 'Билет', align: 'right', render: (e: X) => e.ticket },
            { key: 'u', title: 'Игрок', render: (e: X) => (e.user.username ? `@${e.user.username}` : e.user.telegramId) },
            { key: 'f', title: 'Взнос', align: 'right', render: (e: X) => e.feePaid || '' },
            { key: 'd', title: 'Вступил', render: (e: X) => dt(e.createdAt) },
            { key: 's', title: '', render: (e: X) => (e.disqualified ? <Badge tone="bad">снят</Badge> : e.place ? <Badge tone="ok">место {e.place}</Badge> : '') },
          ]}
        />
      </Card>
    </div>
  );
}
