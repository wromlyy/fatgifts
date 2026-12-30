import { StrictMode, useEffect, useMemo, useState, type ComponentType, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { ADMIN_GROUPS, ADMIN_SECTIONS, APP_NAME, applyTheme, type Permission } from '@fw/shared';
import '@fw/shared/tokens.css';
import './admin.css';
import { API_BASE, ApiError, get, getToken, post, registerUnauthorized, setToken } from './api';
import { qc, subscribeToast, useGet } from './lib';
import { Btn, Card, ConfirmHost, Icon, Input, Toast } from './ui';
import { Dashboard } from './sections/dashboard';
import { Users } from './sections/users';
import { Nft, Prizes, WheelEditor } from './sections/game';
import { Payments, Referrals, Withdrawals } from './sections/money';
import { Broadcasts, Channels, Support } from './sections/comms';
import { Campaigns, Content, SettingsPage, Tasks } from './sections/content';
import { Gift, Logs, Risk, System } from './sections/ops';
import { Road } from './sections/road';
import { Upgrade } from './sections/upgrade';
import { Guard } from './sections/guard';
import { Mines } from './sections/mines';
import { Giveaways } from './sections/giveaways';
import { GiftShop } from './sections/giftshop';
import { IpSection } from './sections/ip';
import { initTelegram, tg } from './tg';

initTelegram();

interface Admin { telegramId: string; role: string; permissions: Permission[]; token?: string }

const PAGES: Record<string, ComponentType> = {
  dashboard: Dashboard, giveaways: Giveaways, users: Users, prizes: Prizes, wheel: WheelEditor, road: Road, upgrade: Upgrade, mines: Mines, guard: Guard, withdrawals: Withdrawals, referrals: Referrals,
  payments: Payments, channels: Channels, broadcasts: Broadcasts, tasks: Tasks, campaigns: Campaigns, content: Content,
  settings: () => <SettingsPage />, logs: Logs, gift: Gift, support: Support, system: System, risk: Risk, nft: Nft, giftshop: GiftShop, ip: IpSection,
};
const ROLE_RU: Record<string, string> = { OWNER: 'Владелец', ADMIN: 'Админ', MODERATOR: 'Модератор', ANALYST: 'Аналитик' };
const route = () => window.location.hash.replace(/^#\/?/, '').split('/')[0] || 'dashboard';

function App() {
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [checking, setChecking] = useState(Boolean(getToken()));
  const [page, setPage] = useState(route());
  const [menu, setMenu] = useState(false);
  const [palette, setPalette] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  useEffect(() => subscribeToast(setToastMsg), []);
  // Глобальные цвета из настроек (публичный эндпоинт, работает и до входа).
  useEffect(() => {
    fetch(`${API_BASE}/theme`)
      .then((r) => (r.ok ? r.json() : null))
      .then((t) => applyTheme(t))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    registerUnauthorized(() => setAdmin(null));
    const onHash = () => { setPage(route()); setMenu(false); };
    window.addEventListener('hashchange', onHash);
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    // Сохранённая сессия: вход без повторного подтверждения; сервер продлевает токен.
    if (getToken())
      get<Admin>('/admin/auth/me')
        .then((a) => {
          if (a.token) setToken(a.token);
          setAdmin(a);
        })
        .catch(() => setToken(null))
        .finally(() => setChecking(false));
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (checking) return <main className="login"><div className="skeleton" style={{ width: 320, height: 200 }} /></main>;
  if (!admin) return <><Login onDone={setAdmin} /><Toast msg={toastMsg} /></>;

  const sections = ADMIN_SECTIONS.filter((s) => admin.permissions.includes(s.perm));
  const current = sections.find((s) => s.id === page) ?? sections[0];
  const Page = current ? PAGES[current.id] : null;
  return (
    <div className="shell">
      <aside className={`side${menu ? ' open' : ''}`} aria-label="Разделы">
        <div className="brand">
          <span className="logo" aria-hidden><Icon name="plane" size={20} /></span>
          <span><b>{APP_NAME}</b><small>админ-панель</small></span>
        </div>
        <button type="button" className="kbar" onClick={() => setPalette(true)}>
          <Icon name="search" size={16} />Поиск раздела…<kbd>⌘K</kbd>
        </button>
        <nav>
          {ADMIN_GROUPS.map((g) => {
            const items = sections.filter((s) => s.group === g);
            if (!items.length) return null;
            return (
              <div className="ngroup" key={g}>
                <span>{g}</span>
                <ul className="nav">
                  {items.map((s) => (
                    <li key={s.id}>
                      <a href={`#/${s.id}`} aria-current={current?.id === s.id ? 'page' : undefined}>
                        <Icon name={s.icon} size={18} />
                        {s.title}
                        <Counter id={s.id} />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
        <div className="me-card">
          <span className="avatar" aria-hidden>{admin.telegramId.slice(-2)}</span>
          <span><b>{ROLE_RU[admin.role] ?? admin.role}</b><small className="mono">{admin.telegramId}</small></span>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="row">
            <Btn className="menu-btn" aria-label="Открыть меню" aria-expanded={menu} onClick={() => setMenu(!menu)}>☰</Btn>
            <div>
              <div className="crumbs">{current?.group ?? ''}</div>
              <h1>{current?.title ?? 'Нет доступных разделов'}</h1>
            </div>
          </div>
          <div className="row">
            {admin.permissions.includes('giveaways.manage') && current?.id !== 'giveaways' && (
              <a className="btn btn-gold hide-sm" href="#/giveaways"><Icon name="plus" size={16} />Новый розыгрыш</a>
            )}
            {tg && <a className="btn btn-ghost" href="../">К колесу</a>}
            <Btn variant="ghost" onClick={() => { setToken(null); setAdmin(null); qc.clear(); }}>Выйти</Btn>
          </div>
        </header>
        <main>{Page && <Page />}</main>
        <footer className="muted" style={{ padding: '0 20px 28px', fontSize: 13 }}>Все действия записываются в журнал. Критичные операции подтверждаются отдельно.</footer>
      </div>
      {palette && <Palette sections={sections} onClose={() => setPalette(false)} />}
      <ConfirmHost />
      <Toast msg={toastMsg} />
    </div>
  );
}

/** Счётчики в меню: выводы в очереди, открытые обращения, активные розыгрыши. */
function Counter({ id }: { id: string }) {
  const { data } = useGet<{ withdrawals?: Record<string, number>; support?: number; giveaways?: number }>('/admin/badges', ['withdrawals', 'support', 'giveaways'].includes(id));
  if (!data) return null;
  const n = id === 'withdrawals' ? (data.withdrawals?.PENDING ?? 0) + (data.withdrawals?.PROCESSING ?? 0) : id === 'support' ? data.support ?? 0 : data.giveaways ?? 0;
  if (!n) return null;
  return <span className={`cnt${id === 'giveaways' ? '' : ' red'}`}>{n}</span>;
}

/** Поиск раздела (⌘K). */
function Palette({ sections, onClose }: { sections: typeof ADMIN_SECTIONS; onClose(): void }) {
  const [q, setQ] = useState('');
  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return sections;
    return sections.filter((x) => `${x.title} ${x.group} ${x.keywords ?? ''}`.toLowerCase().includes(s));
  }, [q, sections]);
  const go = (id: string) => {
    window.location.hash = `#/${id}`;
    onClose();
  };
  return (
    <div className="palette" role="dialog" aria-modal="true" aria-label="Поиск раздела" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette-box">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && found[0]) go(found[0].id);
          }}
          placeholder="Раздел: розыгрыши, игроки, выводы…"
          aria-label="Что найти"
        />
        <ul className="palette-list">
          {found.map((s, i) => (
            <li key={s.id}>
              <button type="button" aria-selected={i === 0} onClick={() => go(s.id)}>
                <Icon name={s.icon} size={18} />
                {s.title}
                <span className="g">{s.group}</span>
              </button>
            </li>
          ))}
          {!found.length && <li className="muted pad">Ничего не найдено</li>}
        </ul>
      </div>
    </div>
  );
}

function Login({ onDone }: { onDone(a: Admin): void }) {
  return tg ? <TelegramLogin onDone={onDone} /> : <CodeLogin onDone={onDone} />;
}

/** Вход внутри Telegram: личность подтверждает подпись initData, пароль не нужен. */
function TelegramLogin({ onDone }: { onDone(a: Admin): void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<'checking' | 'admin' | 'denied'>('checking');
  const [name, setName] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await post<{ token: string; admin: Admin }>('/admin/auth/telegram', { initData: tg!.initData });
      setToken(r.token);
      onDone(r.admin);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Нет соединения');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    post<{ admin: boolean; name?: string | null }>('/admin/auth/telegram/check', { initData: tg!.initData })
      .then((r) => {
        setState(r.admin ? 'admin' : 'denied');
        setName(r.name ?? null);
        if (r.admin) void submit();
      })
      .catch(() => setState('denied'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="login">
      <Card>
        <div className="logo" aria-hidden><Icon name="plane" size={38} /></div>
        <h1>Админ-панель</h1>
        {state === 'checking' && <p className="muted">Проверяем доступ…</p>}
        {state === 'denied' && <p className="muted">Этого аккаунта Telegram нет в белом списке администраторов.</p>}
        {state === 'admin' && (
          <>
            <p className="muted">{name ? `${name}, вход подтверждён Telegram.` : 'Вход подтверждён Telegram.'} Пароль не нужен.</p>
            <p className="bad" role="alert" style={{ minHeight: 20 }}>{error}</p>
            {error && <Btn variant="gold" onClick={submit} disabled={busy} style={{ width: '100%' }}>{busy ? 'Входим…' : 'Повторить'}</Btn>}
          </>
        )}
      </Card>
    </main>
  );
}

/** Вход в браузере без пароля: Telegram ID из белого списка → одноразовый код от бота. */
function CodeLogin({ onDone }: { onDone(a: Admin): void }) {
  const [telegramId, setTelegramId] = useState('');
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const finish = (r: { token: string; admin: Admin }) => { setToken(r.token); onDone(r.admin); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!ticket) {
        const r = await post<{ step: string; ticket?: string; token?: string; admin?: Admin }>('/admin/auth/login', { telegramId: telegramId.trim() });
        if (r.token && r.admin) finish(r as { token: string; admin: Admin });
        else if (r.ticket) setTicket(r.ticket);
      } else finish(await post<{ token: string; admin: Admin }>('/admin/auth/code', { ticket, code }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Нет соединения');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="login">
      <Card>
        <div className="logo" aria-hidden><Icon name="plane" size={38} /></div>
        <h1>Вход в админ-панель</h1>
        <p className="muted">Пароль не нужен: код придёт сообщением от бота. Доступ только для Telegram ID из белого списка.</p>
        <form onSubmit={submit} noValidate style={{ textAlign: 'left' }}>
          {!ticket ? (
            <Input label="Ваш Telegram ID" inputMode="numeric" autoComplete="username" value={telegramId} onChange={(e) => setTelegramId(e.target.value.replace(/\D/g, ''))} hint="Узнать свой ID можно у @userinfobot" required />
          ) : (
            <Input label="Код из бота" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} hint="6-значный код действует 5 минут" autoFocus />
          )}
          <p className="bad" role="alert" style={{ minHeight: 20, margin: '4px 0 8px' }}>{error}</p>
          <Btn variant="gold" type="submit" disabled={busy || (!ticket ? !telegramId : code.length !== 6)} style={{ width: '100%' }}>{ticket ? 'Войти' : 'Получить код'}</Btn>
        </form>
      </Card>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={qc}><App /></QueryClientProvider></StrictMode>);
