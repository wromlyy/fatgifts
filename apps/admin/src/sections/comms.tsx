import { useEffect, useState } from 'react';
import { Badge, Btn, Card, Check, Input, Modal, NumberInput, Select, STATUS_TONE, Stat, Table, TextArea, StatusBadge} from '../ui';
import { del, dt, post, put } from '../api';
import { tgTextLength } from '@fw/shared';
import { ButtonsBuilder, ChatPicker, MediaPicker, RichEditor, TgPreview, useBotChats } from '../editor';
import { toast, useAct, useGet, userLabel } from '../lib';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

// ================================================================ 8. Обязательные подписки

const blankCh = { chatId: '', title: '', inviteLink: null, mode: 'SPIN', enabled: true, rewardCoins: 0, rewardSpins: 0, sortOrder: 0 };
const MODES: [string, string][] = [['ENTRY', 'Для входа'], ['SPIN', 'Для прокрута'], ['WITHDRAWAL', 'Для вывода']];

export function Channels() {
  const { data } = useGet<X>('/admin/channels');
  const [edit, setEdit] = useState<X | null>(null);
  const [cfg, setCfg] = useState<X | null>(null);
  const { busy, run } = useAct();
  useEffect(() => data && setCfg(data.settings), [data]);
  return (
    <div className="stack">
      <Card title="Каналы и чаты" actions={<Btn variant="gold" onClick={() => setEdit({ ...blankCh })}>Добавить канал</Btn>}>
        <p className="muted">Бот должен быть администратором канала, иначе getChatMember недоступен и проверка по каналу пропускается.</p>
        <Table
          rows={data?.channels}
          rowKey={(c: X) => c.id}
          onRow={setEdit}
          columns={[
            { key: 't', title: 'Канал', render: (c: X) => <><b>{c.title}</b> <span className="mono muted">{c.chatId}</span></> },
            { key: 'm', title: 'Режим', render: (c: X) => MODES.find(([k]) => k === c.mode)?.[1] },
            { key: 'a', title: 'Права бота', render: (c: X) => (c.botHasAccess ? <Badge tone="ok">есть</Badge> : <Badge tone="bad">нет доступа</Badge>) },
            { key: 'j', title: 'Подписалось', align: 'right', render: (c: X) => c.joinedCount },
            { key: 'l', title: 'Отписалось', align: 'right', render: (c: X) => c.leftCount },
            { key: 'cv', title: 'Конверсия', align: 'right', render: (c: X) => `${c.conversionPct}%` },
            { key: 'r', title: 'Награда', render: (c: X) => [c.rewardCoins && `${c.rewardCoins} мон.`, c.rewardSpins && `${c.rewardSpins} прокр.`].filter(Boolean).join(' + ') || '—' },
            { key: 'x', title: '', render: (c: X) => <Btn disabled={busy} onClick={(e) => { e.stopPropagation(); void run(async () => { const r: X = await post(`/admin/channels/${c.id}/check-access`); toast(r.ok ? `Права ок (${r.status})` : `Нет прав: ${r.error ?? r.status}`, !r.ok); }, undefined, ['/admin/channels']); }}>Проверить права</Btn> },
          ]}
        />
      </Card>
      <BotChatsCard />
      {cfg && (
        <Card title="Правило выполнения">
          <div className="grid-2">
            <Select label="Условие" value={cfg.matchMode} onChange={(e) => setCfg({ ...cfg, matchMode: e.target.value })} options={[['ALL', 'Подписка на все'], ['ANY', 'Любые N из списка']]} />
            {cfg.matchMode === 'ANY' && <NumberInput label="N" value={cfg.anyCount} onChange={(v) => setCfg({ ...cfg, anyCount: v ?? 1 })} min={1} />}
            <NumberInput label="Кеш проверки, с" value={cfg.cacheTtlSec} onChange={(v) => setCfg({ ...cfg, cacheTtlSec: v ?? 60 })} min={5} />
          </div>
          <div className="row end">
            <Btn variant="gold" disabled={busy} onClick={() => run(() => put('/admin/settings/channels', cfg), 'Сохранено', ['/admin/channels'])}>Сохранить</Btn>
          </div>
        </Card>
      )}
      <Modal open={Boolean(edit)} title={edit?.id ? edit.title : 'Новый канал'} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={(e) => { e.preventDefault(); const { id, chatId, title, inviteLink, mode, enabled, rewardCoins, rewardSpins, sortOrder } = edit; void run(async () => { const r: X = await post('/admin/channels', { id, chatId, title, inviteLink, mode, enabled, rewardCoins, rewardSpins, sortOrder }); toast(r.access.ok ? 'Сохранено, права бота в порядке' : `Сохранено, но у бота нет прав: ${r.access.error ?? r.access.status}`, !r.access.ok); }, undefined, ['/admin/channels']).then(() => setEdit(null)); }}>
            <Input label="Канал: @username или числовой chat_id (-100…)" value={edit.chatId} onChange={(e) => setEdit({ ...edit, chatId: e.target.value.trim() })} required />
            <Input label="Название" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required />
            <Input label="Инвайт-ссылка (для приватных)" type="url" value={edit.inviteLink ?? ''} onChange={(e) => setEdit({ ...edit, inviteLink: e.target.value || null })} />
            <div className="grid-2">
              <Select label="Обязательно" value={edit.mode} onChange={(e) => setEdit({ ...edit, mode: e.target.value })} options={MODES} />
              <NumberInput label="Порядок" value={edit.sortOrder} onChange={(v) => setEdit({ ...edit, sortOrder: v ?? 0 })} />
              <NumberInput label="Награда, звёзд (разово)" value={edit.rewardCoins} onChange={(v) => setEdit({ ...edit, rewardCoins: v ?? 0 })} min={0} />
              <NumberInput label="Награда, прокрутов" value={edit.rewardSpins} onChange={(v) => setEdit({ ...edit, rewardSpins: v ?? 0 })} min={0} />
            </div>
            <Check label="Включён" checked={edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} />
            <div className="row end">
              {edit.id && <Btn variant="danger" onClick={() => run(() => del(`/admin/channels/${edit.id}`), 'Удалено', ['/admin/channels']).then(() => setEdit(null))}>Удалить</Btn>}
              <Btn variant="gold" type="submit" disabled={busy}>Сохранить и проверить права</Btn>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

/** Каналы и группы, где бот — админ: из них выбираются каналы для постов и условий розыгрышей. */
function BotChatsCard() {
  const { data } = useBotChats();
  return (
    <Card title="Каналы бота">
      <p className="muted" style={{ marginTop: 0 }}>Добавьте бота администратором в канал — он появится здесь сам. Отсюда каналы выбираются для постов, рассылок и проверки подписки в розыгрышах.</p>
      <Table
        rows={data}
        rowKey={(c: X) => c.chatId}
        empty="Бот пока не добавлен ни в один канал"
        columns={[
          { key: 't', title: 'Канал', render: (c: X) => <><b>{c.title}</b> <span className="mono muted">{c.username ? `@${c.username}` : c.chatId}</span></> },
          { key: 'k', title: 'Тип', render: (c: X) => (c.type === 'channel' ? 'канал' : 'группа') },
          { key: 's', title: 'Бот', render: (c: X) => (c.botStatus === 'administrator' ? <Badge tone="ok">админ</Badge> : <Badge tone="bad">{c.botStatus === 'left' || c.botStatus === 'kicked' ? 'удалён' : 'не админ'}</Badge>) },
          { key: 'p', title: 'Публикация', render: (c: X) => (c.canPost ? <Badge tone="ok">да</Badge> : <Badge tone="muted">нет</Badge>) },
          { key: 'i', title: 'Проверка подписки', render: (c: X) => (c.botStatus === 'administrator' ? <Badge tone="ok">работает</Badge> : <Badge tone="bad">нет прав</Badge>) },
        ]}
      />
      <ChatPicker label="Добавить вручную" value={[]} onChange={() => undefined} chats={[]} />
    </Card>
  );
}

// ================================================================ 9. Рассылки

const SEGMENTS: [string, string][] = [['ALL', 'Все'], ['ACTIVE', 'Активные за N дней'], ['INACTIVE', 'Неактивные N дней'], ['STREAK', 'С серией'], ['WITHDREW', 'С выводом'], ['PAYERS', 'Покупавшие за Stars'], ['NEVER_SPUN', 'Никогда не крутившие'], ['REFERRER', 'По рефереру'], ['LANGUAGE', 'По языку'], ['IDS', 'Ручной список ID']];
const blankB = { title: '', text: '', parseMode: 'HTML', mediaUrl: null, mediaType: null, buttons: [], segment: { kind: 'ALL', days: 7 }, sendDm: true, targetChats: [], scheduledAt: null, isTemplate: false, triggerKey: null };

export function Broadcasts() {
  const { data } = useGet<X[]>('/admin/broadcasts');
  const [edit, setEdit] = useState<X | null>(null);
  const { busy, run } = useAct();
  const inv = ['/admin/broadcasts'];
  const open = (b: X) => setEdit({ ...b, buttons: JSON.parse(b.buttonsJson ?? '[]'), segment: JSON.parse(b.segmentJson ?? '{"kind":"ALL"}'), targetChats: JSON.parse(b.targetChatsJson ?? '[]'), scheduledAt: b.scheduledAt });
  return (
    <div className="stack">
      <Card title="Рассылки" actions={<Btn variant="gold" onClick={() => setEdit({ ...blankB })}>Новая рассылка</Btn>}>
        <Table
          rows={data}
          rowKey={(b: X) => b.id}
          onRow={open}
          columns={[
            { key: 't', title: 'Название', render: (b: X) => <>{b.title} {b.isTemplate && <Badge tone="ice">шаблон</Badge>} {b.triggerKey && <Badge tone="gold">триггер {b.triggerKey}</Badge>}</> },
            { key: 's', title: 'Статус', render: (b: X) => <StatusBadge status={b.status} /> },
            { key: 'w', title: 'Куда', render: (b: X) => [b.sendDm ? 'личка' : '', JSON.parse(b.targetChatsJson ?? '[]').length ? 'каналы' : ''].filter(Boolean).join(' + ') || '—' },
            { key: 'p', title: 'Отправлено', align: 'right', render: (b: X) => `${b.sent} / ${b.total}` },
            { key: 'f', title: 'Ошибки', align: 'right', render: (b: X) => b.failed },
            { key: 'bl', title: 'Заблокировали', align: 'right', render: (b: X) => b.blocked },
            { key: 'c', title: 'Клики', align: 'right', render: (b: X) => b.clicks },
            { key: 'd', title: 'Запуск', render: (b: X) => dt(b.scheduledAt ?? b.startedAt) },
            {
              key: 'x',
              title: '',
              render: (b: X) => (
                <div className="row" onClick={(e) => e.stopPropagation()}>
                  {['DRAFT', 'SCHEDULED'].includes(b.status) && !b.triggerKey && <Btn variant="gold" disabled={busy} onClick={() => run(() => post(`/admin/broadcasts/${b.id}/start`, {}, { confirm: `Запустить рассылку «${b.title}»` }), 'Рассылка запущена', inv)}>Запустить</Btn>}
                  {b.status === 'RUNNING' && <Btn disabled={busy} onClick={() => run(() => post(`/admin/broadcasts/${b.id}/status`, { status: 'PAUSED' }), 'Пауза', inv)}>Пауза</Btn>}
                  {b.status === 'PAUSED' && <Btn disabled={busy} onClick={() => run(() => post(`/admin/broadcasts/${b.id}/status`, { status: 'RUNNING' }), 'Продолжено', inv)}>Продолжить</Btn>}
                  {['RUNNING', 'PAUSED', 'SCHEDULED'].includes(b.status) && <Btn variant="danger" disabled={busy} onClick={() => run(() => post(`/admin/broadcasts/${b.id}/status`, { status: 'CANCELLED' }), 'Отменено', inv)}>Отменить</Btn>}
                  <Btn variant="ghost" disabled={busy} onClick={() => run(() => post(`/admin/broadcasts/${b.id}/duplicate`), 'Копия создана', inv)}>Копия</Btn>
                </div>
              ),
            },
          ]}
        />
      </Card>
      <Modal open={Boolean(edit)} title={edit?.id ? `Рассылка: ${edit.title}` : 'Новая рассылка'} onClose={() => setEdit(null)} wide>
        {edit && <BroadcastForm b={edit} onClose={() => setEdit(null)} />}
      </Modal>
    </div>
  );
}

function BroadcastForm({ b: initial, onClose }: { b: X; onClose(): void }) {
  const [b, setB] = useState<X>({ sendDm: true, ...initial, targetChats: initial.targetChats ?? JSON.parse(initial.targetChatsJson ?? '[]') });
  const [audience, setAudience] = useState<number | null>(null);
  const { busy, run } = useAct();
  const chats = useBotChats().data ?? [];
  const set = (k: string, v: unknown) => setB((p: X) => ({ ...p, [k]: v }));
  const seg = b.segment;
  const setSeg = (k: string, v: unknown) => setB((p: X) => ({ ...p, segment: { ...p.segment, [k]: v } }));
  const editable = !b.id || b.status === 'DRAFT';
  const limit = b.mediaUrl ? 1024 : 4096;
  const tooLong = tgTextLength(b.text) > limit;
  const empty = !b.text && !b.mediaUrl;

  useEffect(() => {
    if (!b.sendDm) return;
    const t = setTimeout(() => {
      post<{ count: number }>('/admin/broadcasts/audience', cleanSeg(seg)).then((r) => setAudience(r.count)).catch(() => setAudience(null));
    }, 400);
    return () => clearTimeout(t);
  }, [seg, b.sendDm]);

  const body = () => ({ id: b.id, title: b.title || 'Без названия', text: b.text, parseMode: 'HTML', mediaUrl: b.mediaUrl, mediaType: b.mediaUrl ? (b.mediaType ?? 'PHOTO') : null, buttons: b.buttons, segment: cleanSeg(seg), sendDm: b.sendDm, targetChats: b.targetChats, scheduledAt: b.scheduledAt ? new Date(b.scheduledAt).toISOString() : null, isTemplate: b.isTemplate, triggerKey: b.triggerKey });
  const save = async (msg = 'Сохранено') => {
    const r: X = await run(() => post('/admin/broadcasts', body()), msg, ['/admin/broadcasts']);
    if (r) setB((p: X) => ({ ...p, id: r.broadcast.id, status: r.broadcast.status }));
    return r;
  };
  const where = [b.sendDm ? `в личку: ${audience ?? '…'} чел.` : '', b.targetChats.length ? `в каналы: ${b.targetChats.join(', ')}` : ''].filter(Boolean).join(' и ');
  const launch = async () => {
    const r = editable ? await save('Сохранено') : { broadcast: b };
    const id = r?.broadcast?.id;
    if (!id) return;
    const started: X = await run(() => post(`/admin/broadcasts/${id}/start`, {}, { confirm: `Отправить «${b.title || 'рассылку'}» ${where}?` }), b.scheduledAt ? 'Запланировано' : 'Отправка началась', ['/admin/broadcasts']);
    if (started) onClose();
  };
  const test = async () => {
    const r = editable ? await save('Сохранено') : { broadcast: b };
    const id = (r as X)?.broadcast?.id;
    if (!id) return;
    await run(async () => {
      const res: X = await post(`/admin/broadcasts/${id}/test`);
      if (!res.ok) throw new Error(res.description);
      if (res.customEmojiDropped) toast('Тест отправлен. Премиум-эмодзи заменены обычными: у бота нет юзернейма с Fragment');
    }, 'Тест отправлен вам в бот');
  };
  const channelTitle = b.targetChats[0] ? chats.find((c: X) => (c.username ? `@${c.username}` : c.chatId) === b.targetChats[0])?.title : undefined;

  return (
    <div className="editor" style={{ gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr)' }}>
      <div>
        <section className="fcard">
          <h3><span className="n">1</span>Сообщение</h3>
          <Input label="Название (видно только в админке)" value={b.title} onChange={(e) => set('title', e.target.value)} disabled={!editable} placeholder="Бесплатный прокрут за подписку" />
          <MediaPicker url={b.mediaUrl} type={b.mediaType} folder="broadcasts" disabled={!editable} onChange={(u, t) => setB((p: X) => ({ ...p, mediaUrl: u, mediaType: t }))} />
          <div style={{ marginTop: 12 }}>
            <RichEditor label={b.mediaUrl ? 'Подпись к медиа' : 'Текст'} value={b.text} onChange={(v) => set('text', v)} limit={limit} disabled={!editable} placeholder="🎁 Бесплатный прокрут за подписку…" />
          </div>
          {b.parseMode === 'MarkdownV2' && <p className="gold" style={{ fontSize: 13 }}>Старая рассылка в MarkdownV2 — при сохранении текст станет Telegram HTML.</p>}
        </section>
        <section className="fcard">
          <h3><span className="n">2</span>Кнопки</h3>
          <ButtonsBuilder value={b.buttons} onChange={(v) => set('buttons', v)} chats={chats} disabled={!editable} />
        </section>
      </div>
      <div>
        <section className="fcard">
          <h3><span className="n">3</span>Куда отправить</h3>
          <Check label="В личку игрокам (от бота)" checked={b.sendDm} onChange={(v) => set('sendDm', v)} />
          {b.sendDm && (
            <>
              <Select label="Кому" value={seg.kind} onChange={(e) => setSeg('kind', e.target.value)} options={SEGMENTS} disabled={!editable} />
              {['ACTIVE', 'INACTIVE'].includes(seg.kind) && <NumberInput label="N дней" value={seg.days} onChange={(v) => setSeg('days', v ?? 7)} min={1} />}
              {seg.kind === 'STREAK' && <NumberInput label="Серия от" value={seg.minStreak ?? 2} onChange={(v) => setSeg('minStreak', v ?? 2)} min={1} />}
              {seg.kind === 'REFERRER' && <Input label="Telegram ID реферера" value={seg.referrerTelegramId ?? ''} onChange={(e) => setSeg('referrerTelegramId', e.target.value.trim())} />}
              {seg.kind === 'LANGUAGE' && <Input label="Код языка" value={seg.language ?? 'ru'} onChange={(e) => setSeg('language', e.target.value.trim())} />}
              {seg.kind === 'IDS' && <TextArea label="Telegram ID через запятую или с новой строки" value={(seg.ids ?? []).join('\n')} onChange={(e) => setSeg('ids', e.target.value.split(/[\s,]+/).filter((x) => /^\d+$/.test(x)))} />}
              <p style={{ margin: '0 0 10px' }}>Получателей: <b className="gold">{audience ?? '…'}</b></p>
            </>
          )}
          <ChatPicker label="В каналы бота (пост)" value={b.targetChats} onChange={(v) => set('targetChats', v)} chats={chats} />
          <Input label="По расписанию (пусто — сразу)" type="datetime-local" value={b.scheduledAt?.slice(0, 16) ?? ''} onChange={(e) => set('scheduledAt', e.target.value || null)} disabled={!editable} />
          <details>
            <summary className="muted" style={{ cursor: 'pointer', fontSize: 13 }}>Шаблон и автотриггер</summary>
            <Check label="Сохранить как шаблон" checked={b.isTemplate} onChange={(v) => set('isTemplate', v)} />
            <Select label="Автотриггер" value={b.triggerKey ?? ''} onChange={(e) => set('triggerKey', e.target.value || null)} options={[['', 'Нет'], ['FREE_SPIN_READY', 'Бесплатный прокрут'], ['STREAK_EXPIRING', 'Серия сгорит'], ['WINBACK', 'Возврат неактивных']]} />
          </details>
        </section>
        <section className="fcard">
          <h3>Предпросмотр</h3>
          <TgPreview html={b.text} mediaUrl={b.mediaUrl} mediaType={b.mediaType} buttons={b.buttons} channel={channelTitle} />
        </section>
        <div className="row end" style={{ marginTop: 12 }}>
          <Btn onClick={onClose}>Закрыть</Btn>
          {editable && <Btn disabled={busy || empty || tooLong} onClick={() => save()}>Сохранить</Btn>}
          <Btn disabled={busy || empty || tooLong} onClick={test}>Тест себе</Btn>
          {editable && !b.triggerKey && <Btn variant="gold" disabled={busy || empty || tooLong || (!b.sendDm && !b.targetChats.length)} onClick={launch}>{b.scheduledAt ? 'Запланировать' : 'Отправить'}</Btn>}
        </div>
        {b.postsJson && b.postsJson !== '[]' && (
          <section className="fcard" style={{ marginTop: 12 }}>
            <h3>Посты в каналах</h3>
            {JSON.parse(b.postsJson).map((p: X) => <div key={p.chatId} className={p.ok ? 'ok' : 'bad'} style={{ fontSize: 13 }}>{p.chatId}: {p.ok ? 'опубликовано' : p.error}</div>)}
          </section>
        )}
      </div>
    </div>
  );
}

function cleanSeg(seg: X) {
  const out: X = { kind: seg.kind };
  if (['ACTIVE', 'INACTIVE'].includes(seg.kind)) out.days = seg.days ?? 7;
  if (seg.kind === 'STREAK') out.minStreak = seg.minStreak ?? 2;
  if (seg.kind === 'REFERRER' && seg.referrerTelegramId) out.referrerTelegramId = seg.referrerTelegramId;
  if (seg.kind === 'LANGUAGE') out.language = seg.language ?? 'ru';
  if (seg.kind === 'IDS') out.ids = seg.ids ?? [];
  return out;
}

// ================================================================ 16. Поддержка

export function Support() {
  const [status, setStatus] = useState('OPEN');
  const { data } = useGet<X[]>(`/admin/support${status ? `?status=${status}` : ''}`);
  const [open, setOpen] = useState<X | null>(null);
  const [reply, setReply] = useState('');
  const { busy, run } = useAct();
  return (
    <Card title="Обращения">
      <div style={{ maxWidth: 240 }}>
        <Select label="Статус" value={status} onChange={(e) => setStatus(e.target.value)} options={[['', 'Все'], ['OPEN', 'Открытые'], ['ANSWERED', 'Отвеченные'], ['CLOSED', 'Закрытые']]} />
      </div>
      <Table rows={data} rowKey={(t: X) => t.id} onRow={(t) => { setOpen(t); setReply(t.adminReply ?? ''); }} columns={[{ key: 'd', title: 'Создано', render: (t: X) => dt(t.createdAt) }, { key: 'u', title: 'Игрок', render: (t: X) => userLabel(t.user) }, { key: 's', title: 'Тема', render: (t: X) => t.subject }, { key: 'st', title: 'Статус', render: (t: X) => <StatusBadge status={t.status} /> }]} />
      <Modal open={Boolean(open)} title={open?.subject ?? ''} onClose={() => setOpen(null)}>
        {open && (
          <>
            <p className="muted">{userLabel(open.user)} · {dt(open.createdAt)}</p>
            <p style={{ whiteSpace: 'pre-wrap' }}>{open.message}</p>
            <TextArea label="Ответ (уйдёт сообщением от бота)" value={reply} onChange={(e) => setReply(e.target.value)} />
            <div className="row end">
              <Btn disabled={busy} onClick={() => run(() => post(`/admin/support/${open.id}/status`, { status: 'CLOSED' }), 'Закрыто', ['/admin/support']).then(() => setOpen(null))}>Закрыть без ответа</Btn>
              <Btn variant="gold" disabled={busy || !reply.trim()} onClick={() => run(async () => { const r: X = await post(`/admin/support/${open.id}/reply`, { reply, close: true }); if (!r.delivered) toast('Сохранено, но бот не смог доставить сообщение', true); }, 'Ответ отправлен', ['/admin/support']).then(() => setOpen(null))}>Ответить и закрыть</Btn>
            </div>
          </>
        )}
      </Modal>
    </Card>
  );
}

export { Stat };
