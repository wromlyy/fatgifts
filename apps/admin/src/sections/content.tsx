import { useEffect, useState } from 'react';
import { ButtonsBuilder, MediaPicker, RichEditor, TgPreview, useBotChats, type PreviewButton } from '../editor';
import { applyTheme, DEFAULT_CONTENT, DEFAULT_SETTINGS, isSafeColor, ringPattern, SEASON_IDS, SEASONS, THEME_LABELS, type GameSettings, type Theme } from '@fw/shared';
import { Badge, Btn, Card, Check, Input, Modal, NumberInput, PercentInput, Select, Table, TextArea } from '../ui';
import { del, dt, post, ppmToPct, put } from '../api';
import { useAct, useGet, userLabel } from '../lib';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

// ================================================================ 10. Задания и промокоды

const TASK_KINDS: [string, string][] = [['DAILY', 'Ежедневный бонус'], ['SUBSCRIBE', 'Подписка на канал'], ['INVITE', 'Приглашения'], ['STREAK', 'Серия'], ['PURCHASE', 'Покупка']];

export function Tasks() {
  const { data } = useGet<X>('/admin/tasks');
  const channels = useGet<X>('/admin/channels').data;
  const [task, setTask] = useState<X | null>(null);
  const [promo, setPromo] = useState<X | null>(null);
  const { busy, run } = useAct();
  const inv = ['/admin/tasks'];
  return (
    <div className="stack">
      <Card title="Задания" actions={<Btn variant="gold" onClick={() => setTask({ kind: 'DAILY', title: '', description: '', target: 1, channelId: null, url: null, rewardCoins: 0, rewardSpins: 0, period: 'ONCE', enabled: true, sortOrder: 0 })}>Добавить задание</Btn>}>
        <Table rows={data?.tasks} rowKey={(t: X) => t.id} onRow={setTask} columns={[{ key: 't', title: 'Задание', render: (t: X) => t.title }, { key: 'k', title: 'Тип', render: (t: X) => TASK_KINDS.find(([k]) => k === t.kind)?.[1] }, { key: 'g', title: 'Цель', align: 'right', render: (t: X) => t.target }, { key: 'r', title: 'Награда', render: (t: X) => `${t.rewardCoins} мон. + ${t.rewardSpins} прокр.` }, { key: 'p', title: 'Период', render: (t: X) => (t.period === 'DAILY' ? 'ежедневно' : 'разово') }, { key: 'c', title: 'Выполнено', align: 'right', render: (t: X) => t._count.completions }, { key: 'e', title: '', render: (t: X) => (t.enabled ? <Badge tone="ok">вкл</Badge> : <Badge>выкл</Badge>) }]} />
      </Card>
      <Card title="Промокоды" actions={<Btn variant="gold" onClick={() => setPromo({ code: '', rewardCoins: 0, rewardSpins: 1, maxUses: 100, expiresAt: null, boundTelegramId: null, enabled: true })}>Создать промокод</Btn>}>
        <Table rows={data?.promos} rowKey={(p: X) => p.id} onRow={(p) => setPromo({ ...p, boundTelegramId: p.boundUser?.telegramId ?? null })} columns={[{ key: 'c', title: 'Код', render: (p: X) => <span className="mono">{p.code}</span> }, { key: 'r', title: 'Награда', render: (p: X) => `${p.rewardCoins} мон. + ${p.rewardSpins} прокр.` }, { key: 'u', title: 'Активаций', align: 'right', render: (p: X) => `${p.usedCount} / ${p.maxUses ?? '∞'}` }, { key: 'e', title: 'До', render: (p: X) => dt(p.expiresAt) }, { key: 'b', title: 'Для', render: (p: X) => (p.boundUser ? userLabel(p.boundUser) : 'всех') }, { key: 's', title: '', render: (p: X) => (p.enabled ? <Badge tone="ok">вкл</Badge> : <Badge>выкл</Badge>) }]} />
      </Card>

      <Modal open={Boolean(task)} title={task?.id ? 'Задание' : 'Новое задание'} onClose={() => setTask(null)}>
        {task && (
          <form onSubmit={(e) => { e.preventDefault(); const { _count: _c, createdAt: _a, updatedAt: _b, ...body } = task; void run(() => post('/admin/tasks', { ...body, description: body.description || null, url: body.url || null, channelId: body.kind === 'SUBSCRIBE' ? body.channelId : null }), 'Сохранено', inv).then(() => setTask(null)); }}>
            <Select label="Тип" value={task.kind} onChange={(e) => setTask({ ...task, kind: e.target.value })} options={TASK_KINDS} />
            <Input label="Название" value={task.title} maxLength={80} onChange={(e) => setTask({ ...task, title: e.target.value })} required />
            <Input label="Описание" value={task.description ?? ''} maxLength={300} onChange={(e) => setTask({ ...task, description: e.target.value })} />
            {task.kind === 'SUBSCRIBE' && <Select label="Канал" value={task.channelId ?? ''} onChange={(e) => setTask({ ...task, channelId: e.target.value || null })} options={[['', '—'], ...((channels?.channels ?? []).map((c: X) => [c.id, c.title]) as [string, string][])]} />}
            <Input label="Ссылка (необязательно)" type="url" value={task.url ?? ''} onChange={(e) => setTask({ ...task, url: e.target.value })} />
            <div className="grid-2">
              <NumberInput label="Цель (кол-во)" value={task.target} onChange={(v) => setTask({ ...task, target: v ?? 1 })} min={1} />
              <Select label="Период" value={task.period} onChange={(e) => setTask({ ...task, period: e.target.value })} options={[['ONCE', 'Разово'], ['DAILY', 'Ежедневно']]} />
              <NumberInput label="Звёзды" value={task.rewardCoins} onChange={(v) => setTask({ ...task, rewardCoins: v ?? 0 })} min={0} />
              <NumberInput label="Прокруты" value={task.rewardSpins} onChange={(v) => setTask({ ...task, rewardSpins: v ?? 0 })} min={0} />
              <NumberInput label="Порядок" value={task.sortOrder} onChange={(v) => setTask({ ...task, sortOrder: v ?? 0 })} />
            </div>
            <Check label="Включено" checked={task.enabled} onChange={(v) => setTask({ ...task, enabled: v })} />
            <div className="row end">
              {task.id && <Btn variant="danger" onClick={() => run(() => del(`/admin/tasks/${task.id}`), 'Удалено', inv).then(() => setTask(null))}>Удалить</Btn>}
              <Btn variant="gold" type="submit" disabled={busy}>Сохранить</Btn>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(promo)} title={promo?.id ? `Промокод ${promo.code}` : 'Новый промокод'} onClose={() => setPromo(null)}>
        {promo && (
          <form onSubmit={(e) => { e.preventDefault(); void run(() => post('/admin/promos', { id: promo.id, code: promo.code, rewardCoins: promo.rewardCoins, rewardSpins: promo.rewardSpins, maxUses: promo.maxUses, expiresAt: promo.expiresAt ? new Date(promo.expiresAt).toISOString() : null, boundTelegramId: promo.boundTelegramId || null, enabled: promo.enabled }), 'Сохранено', inv).then(() => setPromo(null)); }}>
            <Input label="Код" value={promo.code} pattern="[A-Za-z0-9_-]{3,32}" onChange={(e) => setPromo({ ...promo, code: e.target.value.toUpperCase() })} required />
            <div className="grid-2">
              <NumberInput label="Звёзды" value={promo.rewardCoins} onChange={(v) => setPromo({ ...promo, rewardCoins: v ?? 0 })} min={0} />
              <NumberInput label="Прокруты" value={promo.rewardSpins} onChange={(v) => setPromo({ ...promo, rewardSpins: v ?? 0 })} min={0} />
              <NumberInput label="Лимит активаций (пусто — без лимита)" value={promo.maxUses} onChange={(v) => setPromo({ ...promo, maxUses: v })} min={1} />
              <Input label="Действует до" type="datetime-local" value={promo.expiresAt?.slice(0, 16) ?? ''} onChange={(e) => setPromo({ ...promo, expiresAt: e.target.value || null })} />
            </div>
            <Input label="Только для Telegram ID (необязательно)" value={promo.boundTelegramId ?? ''} onChange={(e) => setPromo({ ...promo, boundTelegramId: e.target.value.trim() })} />
            <Check label="Включён" checked={promo.enabled} onChange={(v) => setPromo({ ...promo, enabled: v })} />
            <div className="row end">
              {promo.id && <Btn variant="danger" onClick={() => run(() => del(`/admin/promos/${promo.id}`), 'Выключен', inv).then(() => setPromo(null))}>Выключить</Btn>}
              <Btn variant="gold" type="submit" disabled={busy}>Сохранить</Btn>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

// ================================================================ 11. Акции и события

export function Campaigns() {
  const { data } = useGet<X[]>('/admin/campaigns');
  const [c, setC] = useState<X | null>(null);
  const { busy, run } = useAct();
  const now = Date.now();
  const inv = ['/admin/campaigns'];
  return (
    <Card title="Акции" actions={<Btn variant="gold" onClick={() => setC({ title: '', description: '', bannerUrl: null, bannerLink: null, chanceMultiplierPct: 150, extraChancePpm: 0, bonusSpins: 0, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 7 * 86400_000).toISOString(), enabled: true })}>Новая акция</Btn>}>
      <p className="muted">Множитель и надбавка действуют только на обычные подарки. На ультра-редкий приз не влияют.</p>
      <Table rows={data} rowKey={(x: X) => x.id} onRow={setC} columns={[{ key: 't', title: 'Акция', render: (x: X) => x.title }, { key: 'm', title: 'Шанс', render: (x: X) => `×${x.chanceMultiplierPct / 100}${x.extraChancePpm ? ` + ${ppmToPct(x.extraChancePpm)}` : ''}` }, { key: 'b', title: 'Бонус прокруты', align: 'right', render: (x: X) => x.bonusSpins }, { key: 'p', title: 'Период', render: (x: X) => `${dt(x.startsAt)} — ${dt(x.endsAt)}` }, { key: 's', title: '', render: (x: X) => (!x.enabled ? <Badge>выкл</Badge> : new Date(x.startsAt).getTime() > now ? <Badge tone="ice">запланирована</Badge> : new Date(x.endsAt).getTime() < now ? <Badge>завершена</Badge> : <Badge tone="gold">идёт</Badge>) }]} />
      <Modal open={Boolean(c)} title={c?.id ? c.title : 'Новая акция'} onClose={() => setC(null)}>
        {c && (
          <form onSubmit={(e) => { e.preventDefault(); const { createdAt: _a, updatedAt: _b, ...body } = c; void run(() => post('/admin/campaigns', { ...body, description: body.description || null, bannerUrl: body.bannerUrl || null, bannerLink: body.bannerLink || null, startsAt: new Date(body.startsAt).toISOString(), endsAt: new Date(body.endsAt).toISOString() }), 'Сохранено', inv).then(() => setC(null)); }}>
            <Input label="Название (заголовок баннера)" value={c.title} maxLength={80} onChange={(e) => setC({ ...c, title: e.target.value })} required />
            <Input label="Текст баннера" value={c.description ?? ''} maxLength={500} onChange={(e) => setC({ ...c, description: e.target.value })} />
            <div className="grid-2">
              <NumberInput label="Множитель шанса, % (100 = ×1)" value={c.chanceMultiplierPct} onChange={(v) => setC({ ...c, chanceMultiplierPct: v ?? 100 })} min={100} />
              <PercentInput label="Прибавка к шансу, %" value={c.extraChancePpm} onChange={(v) => setC({ ...c, extraChancePpm: v })} hint="Добавляется к шансу игрока, пока идёт акция" />
              <NumberInput label="Бонусные прокруты (разово)" value={c.bonusSpins} onChange={(v) => setC({ ...c, bonusSpins: v ?? 0 })} min={0} />
              <Input label="URL картинки баннера" value={c.bannerUrl ?? ''} onChange={(e) => setC({ ...c, bannerUrl: e.target.value })} />
              <Input label="Начало" type="datetime-local" value={toLocal(c.startsAt)} onChange={(e) => setC({ ...c, startsAt: e.target.value })} required />
              <Input label="Окончание" type="datetime-local" value={toLocal(c.endsAt)} onChange={(e) => setC({ ...c, endsAt: e.target.value })} required />
            </div>
            <Check label="Включена" checked={c.enabled} onChange={(v) => setC({ ...c, enabled: v })} />
            <div className="row end">
              {c.id && <Btn variant="danger" onClick={() => run(() => del(`/admin/campaigns/${c.id}`), 'Удалено', inv).then(() => setC(null))}>Удалить</Btn>}
              <Btn variant="gold" type="submit" disabled={busy}>Сохранить</Btn>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  );
}

const toLocal = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

// ================================================================ 12. Контент и тексты

const CONTENT_LABELS: Record<string, string> = {
  'bot.welcome': 'Бот: первое сообщение (до проверки)', 'win.text': 'Выигрыш подарка: текст', 'win.claim': 'Выигрыш: кому написать ({username})', 'withdraw.claim': 'Вывод: кому написать ({username})', 'lose.title': 'Проигрыш: заголовок', 'lose.subtitle': 'Проигрыш: подзаголовок', 'lose.invite': 'Проигрыш: приглашение ({spins} — прокрутов за друга)', 'lose.button': 'Проигрыш: кнопка', 'gw.post.button': 'Розыгрыш: кнопка поста', 'gw.results.title': 'Розыгрыш: заголовок итогов', 'gw.results.button': 'Розыгрыш: кнопка итогов', 'bot.captchaPrompt': 'Бот: капча — подсказка', 'bot.captchaOk': 'Бот: капча пройдена', 'bot.captchaFail': 'Бот: капча — ошибка', 'bot.captchaCooldown': 'Бот: кулдаун капчи',
  'bot.openApp': 'Кнопка открытия Mini App', 'bot.giftSent': 'Уведомление: подарок отправлен', 'bot.giftFailed': 'Уведомление: ошибка отправки', 'bot.writeGiftAccount': 'Просьба написать подарочному аккаунту',
  'bot.paymentOk': 'Оплата получена', 'bot.freeSpinReady': 'Триггер: бесплатный прокрут', 'bot.streakExpiring': 'Триггер: серия сгорит', 'bot.winback': 'Триггер: возврат неактивных',
  'bot.maintenance': 'Техработы', 'bot.supportReply': 'Ответ поддержки', 'app.rules': 'Правила (Mini App)', 'app.faq': 'FAQ (бот /help)',
};

export function Content() {
  const { data } = useGet<Record<string, string>>('/admin/content');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const { busy, run } = useAct();
  useEffect(() => data && setDraft(data), [data]);
  if (!data) return <div className="skeleton" style={{ height: 300 }} />;
  return (
    <div className="stack">
    <SeasonPicker />
    <WelcomeEditor />
    <ThemeEditor />
    <DecorSettings />
    <Card title="Тексты бота и Mini App">
      <p className="muted">Подстановки в фигурных скобках ({'{prize}'}, {'{attempts}'} и т.п.) заменяются автоматически. Изменения применяются в течение 5 секунд, без выкатки кода.</p>
      {Object.keys(DEFAULT_CONTENT).filter((k) => k !== 'welcome.text').map((k) => (
        <div key={k}>
          {k === 'bot.welcome' ? (
            <RichEditor label={CONTENT_LABELS[k]} value={draft[k] ?? ''} onChange={(v) => setDraft({ ...draft, [k]: v })} minHeight={90} />
          ) : (
            <TextArea label={CONTENT_LABELS[k] ?? k} value={draft[k] ?? ''} rows={k.startsWith('app.') ? 5 : 2} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
          )}
          {draft[k] !== data[k] && (
            <div className="row" style={{ marginTop: -6, marginBottom: 12 }}>
              <Btn variant="gold" disabled={busy} onClick={() => run(() => put(`/admin/content/${k}`, { value: draft[k] }), 'Текст сохранён', ['/admin/content'])}>Сохранить</Btn>
              <Btn variant="ghost" onClick={() => setDraft({ ...draft, [k]: data[k] })}>Отменить</Btn>
            </div>
          )}
        </div>
      ))}
    </Card>
    </div>
  );
}

// ================================================================ Оформление (глобальные цвета)

const COLOR_KEYS = (Object.keys(THEME_LABELS) as (keyof Theme)[]).filter((k) => k !== 'orbs');

const PRESETS: { name: string; theme: Partial<Theme> }[] = [
  { name: 'Telegram (по умолчанию)', theme: DEFAULT_SETTINGS.theme },
  { name: 'Изумруд', theme: { bg: '#0C1714', surface: 'rgba(24,40,35,0.88)', accent: '#7EE2B8', accentDeep: '#4CC79A', onAccent: '#06160F', info: '#93D5F5' } },
  { name: 'Сапфир', theme: { bg: '#0D1220', surface: 'rgba(28,36,58,0.88)', accent: '#A9C8FF', accentDeep: '#7FA8F2', onAccent: '#08101F', info: '#B9C4FB' } },
  { name: 'Розовый', theme: { bg: '#170F14', surface: 'rgba(46,30,40,0.88)', accent: '#FFB3C4', accentDeep: '#F28AA4', onAccent: '#1A070C', info: '#FCC4CF' } },
  { name: 'Светлая', theme: { bg: '#F5F1EA', surface: 'rgba(255,255,255,0.9)', text: '#1B1F27', textMuted: '#5A6270', accent: '#F2BD57', accentDeep: '#E0A23C', onAccent: '#1B1406', info: '#3F6FD8', success: '#178A57', danger: '#C93C3C', orbs: false } },
];

const WELCOME_VARS: [string, string][] = [['{name}', 'имя игрока'], ['{appName}', 'название'], ['{friends}', 'приглашено друзей'], ['{chance}', 'общий шанс'], ['{streak}', 'серия дней'], ['{spins}', 'обычных круток'], ['{premium}', 'премиум-круток'], ['{premiumX}', 'множитель премиум'], ['{inviteSpins}', 'прокрутов за друга'], ['{refLink}', 'реф-ссылка']];
const SAMPLE: Record<string, string> = { '{name}': 'Михаил', '{appName}': 'Колесо подарков', '{friends}': '0', '{chance}': '1%', '{streak}': '1', '{spins}': '1', '{premium}': '0', '{premiumX}': '5', '{inviteSpins}': '1', '{inviteWord}': 'прокрут', '{refLink}': 't.me/bot?startapp=ref_x' };

/** Приветствие в боте: баннер, текст с премиум-эмодзи и подстановками, цветные кнопки. */
function WelcomeEditor() {
  const settings = useGet<GameSettings>('/admin/settings').data;
  const content = useGet<Record<string, string>>('/admin/content').data;
  const chats = useBotChats().data ?? [];
  const { busy, run } = useAct();
  const [w, setW] = useState<{ mediaUrl: string | null; mediaType: string | null; buttons: PreviewButton[][]; text: string } | null>(null);
  useEffect(() => {
    if (!settings || !content || w) return;
    const ws = (settings as X).welcome ?? DEFAULT_SETTINGS.welcome;
    let buttons: PreviewButton[][] = [];
    try {
      buttons = JSON.parse(ws.buttonsJson || '[]');
    } catch {
      buttons = [];
    }
    setW({ mediaUrl: ws.mediaUrl || null, mediaType: ws.mediaType || 'PHOTO', buttons, text: content['welcome.text'] ?? DEFAULT_CONTENT['welcome.text'] ?? '' });
  }, [settings, content, w]);
  if (!w) return <div className="skeleton" style={{ height: 200 }} />;
  const save = () =>
    run(async () => {
      await put('/admin/settings/welcome', { mediaUrl: w.mediaUrl ?? '', mediaType: w.mediaType ?? 'PHOTO', buttonsJson: JSON.stringify(w.buttons) });
      await put('/admin/content/welcome.text', { value: w.text });
    }, 'Приветствие сохранено', ['/admin/settings', '/admin/content']);
  const sample = w.text.replace(/\{\w+\}/g, (m) => SAMPLE[m] ?? m);
  // Баннер, присланный боту в /admin → «Приветствие», хранится как file_id Telegram — здесь его не показать.
  const fromBot = Boolean(w.mediaUrl && /^[A-Za-z0-9_-]{20,}$/.test(w.mediaUrl));
  const mediaSrc = fromBot ? null : w.mediaUrl && w.mediaUrl.startsWith('/') && !w.mediaUrl.startsWith('/uploads') ? `..${w.mediaUrl}` : w.mediaUrl;
  return (
    <Card title="Приветствие в боте" actions={<><Btn disabled={busy} onClick={() => run(async () => { await save(); const r: X = await post('/admin/welcome/test'); if (!r.ok) throw new Error(r.error); }, 'Отправлено вам в бот')}>Тест себе</Btn><Btn variant="gold" disabled={busy} onClick={save}>Сохранить</Btn></>}>
      <p className="muted" style={{ marginTop: 0 }}>Баннер — любое фото, GIF или видео. Приходит после капчи и на /start. Ещё проще — прямо в боте: /admin → «Приветствие», пришлите фото и текст. Премиум-эмодзи в тексте и на кнопках видны, если у владельца бота есть Telegram Premium.</p>
      <div className="editor" style={{ gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)' }}>
        <div>
          <MediaPicker url={mediaSrc} type={w.mediaType} folder="banners" onChange={(u, t) => setW({ ...w, mediaUrl: u, mediaType: t ?? 'PHOTO' })} />
          {fromBot && <p className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>Баннер загружен через бота — посмотреть его можно кнопкой «Тест себе». Чтобы заменить, загрузите новый здесь или пришлите фото боту: /admin → Приветствие.</p>}
          <div style={{ marginTop: 12 }}>
            <RichEditor label="Текст" value={w.text} onChange={(v) => setW({ ...w, text: v })} limit={w.mediaUrl ? 1024 : 4096} minHeight={180} />
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>Подстановки: {WELCOME_VARS.map(([k, t]) => <span key={k} title={t}><code className="mono">{k}</code> — {t}; </span>)}</p>
          <h3 style={{ margin: '14px 0 8px' }}>Кнопки</h3>
          <ButtonsBuilder value={w.buttons} onChange={(v) => setW({ ...w, buttons: v })} chats={chats} invite />
        </div>
        <div>
          <h3 style={{ margin: '0 0 8px' }}>Так увидит игрок</h3>
          <TgPreview html={sample} mediaUrl={mediaSrc} mediaType={w.mediaType} buttons={w.buttons} />
        </div>
      </div>
    </Card>
  );
}

/** Праздничные темы Mini App: включается одна, по умолчанию — ни одной. */
export function SeasonPicker() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const { busy, run } = useAct();
  if (!data) return <div className="skeleton" style={{ height: 240 }} />;
  const active = data.season?.active ?? 'none';
  const on = active !== 'none';
  const set = (id: string) => run(() => put('/admin/settings/season', { active: id }), id === 'none' ? 'Тема выключена' : `Тема «${SEASONS[id as keyof typeof SEASONS].title}» включена`, ['/admin/settings']);
  return (
    <Card title="Праздничные темы" actions={on ? <Btn variant="danger" disabled={busy} onClick={() => set('none')}>Выключить тему</Btn> : <Badge>все выключены</Badge>}>
      <p className="muted" style={{ marginTop: 0 }}>Тема меняет цвета вкладок, узор, обод колеса и картинку для сторис, на фоне летят снег, сердца или листья. Сама по датам не включается. Игроки увидят её в течение 30 секунд.</p>
      <div className="season-grid">
        {SEASON_IDS.map((id) => {
          const s = SEASONS[id];
          const current = active === id;
          return (
            <div key={id} className="season-card" data-active={current || undefined}>
              <div className="season-art" style={{ background: `radial-gradient(circle at 50% 45%, ${s.tones[0].a}, ${s.tones[0].b} 60%, ${s.tones[0].c})` }}>
                <svg viewBox="400 400 400 400" preserveAspectRatio="xMidYMid slice" fill={s.tones[0].c} aria-hidden dangerouslySetInnerHTML={{ __html: ringPattern(s, 1200, [50, 92, 136, 182, 230]) }} />
                <span className="season-dots" aria-hidden>{s.tones.map((t) => <i key={t.b} style={{ background: t.b }} />)}</span>
              </div>
              <b>{s.title}{current && <> <Badge tone="ok">включена</Badge></>}</b>
              <small className="muted">{s.when}</small>
              <div className="row" style={{ gap: 6 }}>
                <Btn variant={current ? 'danger' : 'gold'} disabled={busy} onClick={() => set(current ? 'none' : id)}>{current ? 'Выключить' : 'Включить'}</Btn>
                <a className="btn btn-ghost" href={`../?season=${id}`} target="_blank" rel="noreferrer">Посмотреть</a>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Глобальные цвета админки. Предпросмотр применяется к текущей странице. */
export function ThemeEditor() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const [t, setT] = useState<Theme | null>(null);
  const [preview, setPreview] = useState(false);
  const { busy, run } = useAct();

  useEffect(() => {
    if (data) setT(data.theme);
  }, [data]);
  useEffect(() => {
    if (preview && t) applyTheme(t);
    if (!preview && data) applyTheme(data.theme);
  }, [preview, t, data]);

  if (!t) return <div className="skeleton" style={{ height: 240 }} />;
  const set = (k: keyof Theme, v: string | boolean) => setT({ ...t, [k]: v } as Theme);
  const bad = COLOR_KEYS.filter((k) => !isSafeColor(String(t[k])));

  return (
    <Card title="Оформление: глобальные цвета">
      <p className="muted" style={{ marginTop: 0 }}>
        Цвета админки. У Mini App палитра своя, её меняют праздничные темы выше. Формат: <code>#RRGGBB</code>, <code>rgb()</code> или <code>rgba()</code> (для стеклянных поверхностей удобна прозрачность).
      </p>
      <div className="row">
        {PRESETS.map((p) => (
          <Btn key={p.name} onClick={() => setT({ ...t, ...p.theme } as Theme)}>
            {p.name}
          </Btn>
        ))}
      </div>
      <div className="grid-2" style={{ marginTop: 12 }}>
        {COLOR_KEYS.map((k) => {
          const value = String(t[k] ?? '');
          const hex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : null;
          return (
            <div className="field" key={k}>
              <label htmlFor={`th-${k}`}>{THEME_LABELS[k]}</label>
              <div className="row" style={{ gap: 8 }}>
                <input
                  id={`th-${k}`}
                  value={value}
                  onChange={(e) => set(k, e.target.value)}
                  aria-invalid={!isSafeColor(value)}
                  style={{ flex: 1, minWidth: 0 }}
                  spellCheck={false}
                />
                <input
                  type="color"
                  aria-label={`${THEME_LABELS[k]}: выбрать цвет`}
                  value={hex ?? '#000000'}
                  onChange={(e) => set(k, e.target.value.toUpperCase())}
                  style={{ width: 54, padding: 4 }}
                />
              </div>
              {!isSafeColor(value) && <small className="bad">Недопустимое значение цвета</small>}
            </div>
          );
        })}
      </div>
      <Check label={THEME_LABELS.orbs} checked={t.orbs} onChange={(v) => set('orbs', v)} />
      <div className="row end">
        <Check label="Предпросмотр на этой странице" checked={preview} onChange={setPreview} />
        <Btn onClick={() => setT(DEFAULT_SETTINGS.theme)}>Сбросить к стандарту</Btn>
        <Btn variant="gold" disabled={busy || bad.length > 0} onClick={() => run(() => put('/admin/settings/theme', t), 'Оформление сохранено', ['/admin/settings'])}>
          Сохранить
        </Btn>
      </div>
    </Card>
  );
}

// ================================================================ 13. Настройки


const SECTION_TITLES: Partial<Record<keyof GameSettings, string>> = {
  arena: 'Арена', crypto: 'Пополнение криптой',
  chance: 'Шанс', freeSpin: 'Бесплатный прокрут', referral: 'Рефералы и холд', economy: 'Экономика', triggers: 'Автотриггеры',
  caps: 'Кепки на колесе', maintenance: 'Техработы', features: 'Флаги функций', broadcast: 'Рассылки', captcha: 'Капча', risk: 'Риск-скоринг',
};

/** Список строк: свободный ввод (запятые, пробелы), разбор при каждом изменении без потери набираемого текста. */
function ListField({ label, value, hint, onChange }: { label: string; value: string[]; hint?: string; onChange(v: string[]): void }) {
  const [draft, setDraft] = useState(value.join(', '));
  useEffect(() => {
    // Внешнее значение сменилось (сброс/сохранение) — синхронизируем черновик.
    const parsed = draft.split(/[\s,]+/).filter((x) => /^\d+$/.test(x));
    if (parsed.join(',') !== value.join(',')) setDraft(value.join(', '));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Input
      label={label}
      value={draft}
      hint={hint}
      inputMode="numeric"
      spellCheck={false}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(e.target.value.split(/[\s,]+/).filter((x) => /^\d+$/.test(x)));
      }}
    />
  );
}

/** Фон с премиум-эмодзи — рядом с редактором цветов. */
export function DecorSettings() {
  const { data } = useGet<GameSettings>('/admin/settings');
  if (!data) return null;
  return <SettingsSection section="decor" value={data.decor} title="Фон: разбросанные премиум-эмодзи" />;
}

const FIELD_LABELS: Record<string, string> = {
  usdPerStar: 'Цена одной звезды, $', gramBonusPercent: 'Бонус за оплату в Gram, %', minStars: 'Минимум за раз, звёзд', maxStars: 'Максимум за раз, звёзд',
  feePercent: 'Комиссия бота, %',
  basePpm: 'Базовый шанс на подарок, %', streakBonusPpmPerDay: 'Прибавка за каждый день серии, %', friendBonusPpm: 'Прибавка за каждого активного друга, %', capPpm: 'Максимальный шанс, %', boostedSpinsPerDay: 'Сколько первых прокрутов в сутки с повышенным шансом', boostedExtraPpm: 'Прибавка повышенного прокрута, %', activeFriendDays: 'Друг активен, если крутил за последние N дней', exchangeSpinChancePpm: 'Шанс прокрута, полученного обменом, %', paidMultiplier: 'Прокрут за Stars: шанс на подарок ×N', paidCapPpm: 'Максимальный шанс прокрута за Stars, %',
  intervalMinutes: 'Интервал бесплатного прокрута, мин',
  friendSpins: 'Другу при входе, прокрутов', referrerSpins: 'Пригласившему, прокрутов', minSpins: 'Холд: мин. прокрутов друга', minHours: 'Холд: мин. часов', maxRiskScore: 'Макс. риск друга',
  coinsPerStar: 'Внутренних звёзд за 1 Telegram Star', dailyBonusCoins: 'Ежедневный бонус, звёзд',
  freeSpinReminder: 'Напоминать о бесплатном прокруте', streakExpiring: '«Серия сгорит»', winbackDays: 'Возврат неактивных через N дней', winbackEnabled: 'Возврат неактивных',
  enabled: 'Включено', message: 'Текст', tasks: 'Задания', promo: 'Промокоды', feed: 'Лента', topup: 'Докидывание звёздами', support: 'Поддержка', perSecond: 'Сообщений в секунду',
  emojiIds: 'ID премиум-эмодзи', count: 'Сколько эмодзи на экране', opacity: 'Прозрачность (0–1)',
  name: 'Название (мн. число)', emojiId: 'ID премиум-эмодзи кепки', target: 'Сколько кепок на подарок', rewardPrizeSlug: 'Подарок за кепки (slug приза)',
};

const FIELD_HINTS: Record<string, string> = {
  usdPerStar: '0.015 = 100 звёзд за 1,50 $',
  gramBonusPercent: 'Работает в xRocket. В Wallet монету выбирает покупатель, бонуса там нет',
  emojiIds: 'Из <tg-emoji emoji-id="…">. Картинку бот получает через Bot API; можно несколько ID',
  opacity: 'Например 0.2 — мягко, 0.4 — заметно',
  emojiId: 'Из <tg-emoji emoji-id="…">: картинку получает бот. Пока бот не настроен, показывается запасная кепка',
  rewardPrizeSlug: 'bear — Мишка, heart — Сердце, rose — Роза… (см. раздел «Призы»)',
};

export function SettingsPage({ only }: { only?: (keyof GameSettings)[] }) {
  const { data } = useGet<GameSettings>('/admin/settings');
  const sections = (only ?? (Object.keys(SECTION_TITLES) as (keyof GameSettings)[])).filter((s) => s !== 'captcha' && s !== 'risk' ? true : Boolean(only));
  if (!data) return <div className="skeleton" style={{ height: 300 }} />;
  return (
    <div className="stack">
      {sections.map((s) => (
        <SettingsSection key={s} section={s} value={data[s] as X} />
      ))}
    </div>
  );
}

export function SettingsSection({ section, value, title }: { section: keyof GameSettings; value: X; title?: string }) {
  const [v, setV] = useState<X>(value);
  const { busy, run } = useAct();
  useEffect(() => setV(value), [value]);
  const defaults = DEFAULT_SETTINGS[section] as X;
  const dirty = JSON.stringify(v) !== JSON.stringify(value);
  return (
    <Card title={title ?? SECTION_TITLES[section] ?? section}>
      <div className="grid-2">
        {Object.keys(defaults).map((k) => {
          const d = defaults[k];
          const lbl = FIELD_LABELS[k] ?? k;
          if (typeof d === 'boolean') return <Check key={k} label={lbl} checked={Boolean(v[k])} onChange={(x) => setV({ ...v, [k]: x })} />;
          if (k === 'opacity') return <NumberInput key={k} label={lbl} value={v[k]} min={0} step={0.01} onChange={(x) => setV({ ...v, [k]: Math.min(1, Math.max(0, x ?? 0)) })} hint={FIELD_HINTS[k]} />;
          // Массив строк (ID эмодзи — 19 цифр, больше точности Number) хранится строками.
          if (Array.isArray(d) && typeof d[0] === 'string')
            return <ListField key={k} label={`${lbl} (через запятую)`} value={v[k] ?? []} hint={FIELD_HINTS[k]} onChange={(list) => setV({ ...v, [k]: list })} />;
          if (typeof d === 'number' && /Ppm(PerDay)?$/.test(k)) return <PercentInput key={k} label={lbl} value={v[k]} onChange={(x) => setV({ ...v, [k]: x })} hint={FIELD_HINTS[k]} />;
          if (typeof d === 'number') return <NumberInput key={k} label={lbl} value={v[k]} min={0} step={k === 'usdPerStar' ? 0.001 : undefined} onChange={(x) => setV({ ...v, [k]: x ?? 0 })} hint={FIELD_HINTS[k]} />;
          if (Array.isArray(d)) return <Input key={k} label={`${lbl} (через запятую)`} value={(v[k] ?? []).join(', ')} onChange={(e) => setV({ ...v, [k]: e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => Number.isFinite(x)) })} />;
          if (k === 'kind') return <Select key={k} label="Тип капчи" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} options={[['IMAGE_TEXT', 'Картинка с символами'], ['PICK_OBJECT', 'Выбор объекта из 6'], ['MATH', 'Математический пример'], ['BUTTON_ORDER', 'Кнопки по порядку']]} />;
          if (k === 'matchMode') return null;
          return <Input key={k} label={lbl} value={v[k] ?? ''} hint={FIELD_HINTS[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />;
        })}
      </div>
      {dirty && (
        <div className="row end">
          <Btn onClick={() => setV(value)}>Отменить</Btn>
          <Btn variant="gold" disabled={busy} onClick={() => run(() => put(`/admin/settings/${section}`, v), 'Настройки сохранены', ['/admin/settings', '/admin/'])}>Сохранить</Btn>
        </div>
      )}
    </Card>
  );
}
