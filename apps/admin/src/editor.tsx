import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { escapeTg, parseTgHtml, sanitizeTgHtml, tgTextLength, type TgNode } from '@fw/shared';
import { API_BASE, post, upload } from './api';
import { toast, useAct, useGet } from './lib';
import { Btn, Icon } from './ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type X = any;

export const emojiSrc = (id: string) => `${API_BASE}/emoji/${id}`;
const COMMON = ['🎁', '🔥', '⭐', '💎', '🎉', '❤️', '✅', '👇', '🚀', '🏆', '⚡', '🎯', '💰', '🧸', '🌹', '🍀', '😍', '🤩', '👀', '📣'];

// ================================================================ Telegram HTML ⇄ DOM редактора

function nodesToEditorHtml(nodes: TgNode[]): string {
  return nodes
    .map((n) => {
      if (n.t === 'text') return escapeTg(n.v).replace(/\n/g, '<br>');
      if (n.t === 'emoji') return `<img class="tg-emoji" data-id="${n.id}" alt="${escapeTg(n.alt)}" src="${emojiSrc(n.id)}" contenteditable="false" draggable="false">`;
      if (n.t === 'a') return `<a href="${escapeTg(n.href).replace(/"/g, '&quot;')}">${nodesToEditorHtml(n.c)}</a>`;
      const tag = { b: 'b', i: 'i', u: 'u', s: 's', code: 'code', pre: 'pre', quote: 'blockquote', spoiler: 'span' }[n.t];
      return n.t === 'spoiler' ? `<span class="tg-spoiler">${nodesToEditorHtml(n.c)}</span>` : `<${tag}>${nodesToEditorHtml(n.c)}</${tag}>`;
    })
    .join('');
}

/** DOM редактора → Telegram HTML (с последующей очисткой общим санитайзером). */
function domToTgHtml(root: Node): string {
  const out: string[] = [];
  const walk = (node: Node) => {
    node.childNodes.forEach((ch) => {
      if (ch.nodeType === Node.TEXT_NODE) {
        out.push(escapeTg((ch.textContent ?? '').replace(/\u200b/g, '')));
        return;
      }
      if (!(ch instanceof HTMLElement)) return;
      const tag = ch.tagName.toLowerCase();
      if (tag === 'br') {
        out.push('\n');
        return;
      }
      if (tag === 'img' && ch.dataset.id) {
        out.push(`<tg-emoji emoji-id="${ch.dataset.id}">${escapeTg(ch.getAttribute('alt') || '⭐')}</tg-emoji>`);
        return;
      }
      const block = tag === 'div' || tag === 'p';
      if (block && out.length && !out[out.length - 1].endsWith('\n')) out.push('\n');
      const style = ch.style;
      const map: Record<string, string> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', strike: 's', del: 's', code: 'code', pre: 'pre', blockquote: 'blockquote', a: 'a' };
      let open = '';
      let close = '';
      if (ch.classList.contains('tg-spoiler')) [open, close] = ['<tg-spoiler>', '</tg-spoiler>'];
      else if (tag === 'a') [open, close] = [`<a href="${(ch.getAttribute('href') ?? '').replace(/"/g, '&quot;')}">`, '</a>'];
      else if (map[tag]) [open, close] = [`<${map[tag]}>`, `</${map[tag]}>`];
      else if (tag === 'span' || tag === 'font') {
        // execCommand иногда ставит стили вместо тегов
        if (style.fontWeight === 'bold' || Number(style.fontWeight) >= 600) [open, close] = ['<b>', '</b>'];
        else if (style.fontStyle === 'italic') [open, close] = ['<i>', '</i>'];
      }
      out.push(open);
      walk(ch);
      out.push(close);
    });
  };
  walk(root);
  return sanitizeTgHtml(out.join(''));
}

// ================================================================ Редактор

interface RichEditorProps {
  label: string;
  value: string;
  onChange(html: string): void;
  /** Лимит Telegram: 4096 для текста, 1024 для подписи к фото/видео. */
  limit?: number | null;
  placeholder?: string;
  minHeight?: number;
  disabled?: boolean;
  /** Однострочное поле (заголовок): Enter не переносит строку, панель компактнее. */
  singleLine?: boolean;
}

/**
 * Редактор в разметке Telegram: жирный, курсив, подчёркнутый, зачёркнутый, спойлер, ссылка, код,
 * цитата и премиум-эмодзи. Сохраняет чистый Telegram HTML — его же отправляет бот и показывает Mini App.
 */
export function RichEditor({ label, value, onChange, limit = 4096, placeholder = 'Текст сообщения…', minHeight = 150, disabled, singleLine }: RichEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string>('');
  const range = useRef<Range | null>(null);
  const [raw, setRaw] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const id = useMemo(() => `ed-${Math.random().toString(36).slice(2, 8)}`, []);

  // Внешнее значение → DOM (только если пришло не из самого редактора)
  useEffect(() => {
    if (raw || !ref.current || value === last.current) return;
    ref.current.innerHTML = nodesToEditorHtml(parseTgHtml(value));
    last.current = value;
  }, [value, raw]);

  const emit = () => {
    if (!ref.current) return;
    const html = domToTgHtml(ref.current);
    last.current = html;
    onChange(html);
  };

  // Запоминаем выделение внутри редактора — панели (ссылка, эмодзи) забирают фокус.
  useEffect(() => {
    const onSel = () => {
      const sel = document.getSelection();
      if (!sel || !sel.rangeCount || !ref.current) return;
      const r = sel.getRangeAt(0);
      if (!ref.current.contains(r.commonAncestorContainer)) return;
      range.current = r.cloneRange();
      const inTag = (sel2: string) => {
        let n: Node | null = r.startContainer;
        while (n && n !== ref.current) {
          if (n instanceof HTMLElement && n.matches(sel2)) return true;
          n = n.parentNode;
        }
        return false;
      };
      setActive({ b: inTag('b,strong'), i: inTag('i,em'), u: inTag('u'), s: inTag('s,strike,del'), spoiler: inTag('.tg-spoiler'), code: inTag('code'), quote: inTag('blockquote'), a: inTag('a') });
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);

  const restore = () => {
    const el = ref.current;
    if (!el) return null;
    el.focus();
    const sel = document.getSelection();
    if (!sel) return null;
    if (range.current) {
      sel.removeAllRanges();
      sel.addRange(range.current);
    } else {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return sel;
  };

  const exec = (cmd: string) => {
    restore();
    document.execCommand(cmd, false);
    emit();
  };

  /** Обернуть выделение (спойлер, код, цитата) или снять обёртку, если курсор уже внутри. */
  const wrap = (make: () => HTMLElement, match: string) => {
    const sel = restore();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    let n: Node | null = r.startContainer;
    while (n && n !== ref.current) {
      if (n instanceof HTMLElement && n.matches(match)) {
        const parent = n.parentNode!;
        while (n.firstChild) parent.insertBefore(n.firstChild, n);
        parent.removeChild(n);
        emit();
        return;
      }
      n = n.parentNode;
    }
    if (r.collapsed) return toast('Сначала выделите текст');
    const el = make();
    el.appendChild(r.extractContents());
    r.insertNode(el);
    sel.removeAllRanges();
    const after = document.createRange();
    after.setStartAfter(el);
    after.collapse(true);
    sel.addRange(after);
    emit();
  };

  const insertHtml = (html: string) => {
    restore();
    document.execCommand('insertHTML', false, html);
    emit();
  };

  const insertEmoji = (e: { id?: string; alt: string }) => {
    if (e.id) insertHtml(`<img class="tg-emoji" data-id="${e.id}" alt="${escapeTg(e.alt)}" src="${emojiSrc(e.id)}" contenteditable="false" draggable="false">\u200b`);
    else insertHtml(escapeTg(e.alt));
  };

  const applyLink = (url: string) => {
    setLink(null);
    if (!/^(https?:\/\/|tg:\/\/)/i.test(url)) return toast('Ссылка должна начинаться с https://', true);
    const sel = restore();
    if (sel && sel.rangeCount && sel.getRangeAt(0).collapsed) insertHtml(`<a href="${url.replace(/"/g, '&quot;')}">${escapeTg(url)}</a>`);
    else {
      document.execCommand('createLink', false, url);
      emit();
    }
  };

  const len = tgTextLength(value);
  const tools: { key: string; title: string; label: ReactNode; on(): void }[] = [
    { key: 'b', title: 'Жирный (Ctrl+B)', label: <b>B</b>, on: () => exec('bold') },
    { key: 'i', title: 'Курсив (Ctrl+I)', label: <i>I</i>, on: () => exec('italic') },
    { key: 'u', title: 'Подчёркнутый (Ctrl+U)', label: <u>U</u>, on: () => exec('underline') },
    { key: 's', title: 'Зачёркнутый', label: <s>S</s>, on: () => exec('strikeThrough') },
    { key: 'spoiler', title: 'Спойлер — текст скрыт, пока не нажмут', label: <span className="ed-spoiler-ico">▒</span>, on: () => wrap(() => Object.assign(document.createElement('span'), { className: 'tg-spoiler' }), '.tg-spoiler') },
    { key: 'a', title: 'Ссылка', label: <Icon name="link" size={16} />, on: () => (active.a ? exec('unlink') : setLink('https://')) },
    { key: 'code', title: 'Моноширинный (копируется по нажатию)', label: <span className="mono">{'</>'}</span>, on: () => wrap(() => document.createElement('code'), 'code') },
    { key: 'quote', title: 'Цитата', label: <span style={{ fontSize: 18, lineHeight: 1 }}>❝</span>, on: () => wrap(() => document.createElement('blockquote'), 'blockquote') },
  ];

  return (
    <div className="field ed">
      <label htmlFor={id}>{label}</label>
      <div className="ed-box" data-disabled={disabled || undefined}>
        <div className="ed-tools" role="toolbar" aria-label="Форматирование" onMouseDown={(e) => e.target instanceof HTMLElement && e.target.closest('button') && e.preventDefault()}>
          {!raw && tools.map((t) => (
            <button key={t.key} type="button" title={t.title} aria-label={t.title} aria-pressed={Boolean(active[t.key])} disabled={disabled} onClick={t.on}>
              {t.label}
            </button>
          ))}
          {!raw && (
            <button type="button" className="ed-emoji-btn" title="Премиум-эмодзи" aria-pressed={emojiOpen} disabled={disabled} onClick={() => setEmojiOpen((v) => !v)}>
              <span aria-hidden>😀</span> Эмодзи
            </button>
          )}
          {!raw && <button type="button" title="Убрать оформление" aria-label="Убрать оформление" disabled={disabled} onClick={() => exec('removeFormat')}>⌫</button>}
          <span className="ed-sp" />
          <button type="button" title="Редактировать HTML-код" aria-pressed={raw} disabled={disabled} onClick={() => setRaw((v) => !v)}>HTML</button>
        </div>
        {link !== null && (
          <form className="ed-link" onSubmit={(e) => { e.preventDefault(); applyLink(link); }}>
            <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} aria-label="Адрес ссылки" placeholder="https://t.me/…" />
            <Btn className="btn-sm" variant="gold" type="submit">Вставить</Btn>
            <Btn className="btn-sm" variant="ghost" onClick={() => setLink(null)}>Отмена</Btn>
          </form>
        )}
        {emojiOpen && !raw && <EmojiPanel onPick={insertEmoji} />}
        {raw ? (
          <textarea id={id} className="ed-raw" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} onBlur={(e) => onChange(sanitizeTgHtml(e.target.value))} style={{ minHeight }} spellCheck={false} />
        ) : (
          <div
            id={id}
            ref={ref}
            className={`ed-area${singleLine ? ' ed-single' : ''}`}
            role="textbox"
            aria-multiline={!singleLine}
            aria-label={label}
            contentEditable={!disabled}
            suppressContentEditableWarning
            data-placeholder={placeholder}
            style={{ minHeight }}
            onInput={emit}
            onBlur={emit}
            onKeyDown={(e) => {
              if (singleLine && e.key === 'Enter') {
                e.preventDefault();
                return;
              }
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setLink('https://');
              }
            }}
            onPaste={(e) => {
              // Вставка: Telegram-разметка из буфера (<tg-emoji>, <b>…) — как есть, остальное — простым текстом.
              e.preventDefault();
              const text = e.clipboardData.getData('text/plain');
              const clean = singleLine ? text.replace(/\s*\n+\s*/g, ' ') : text;
              if (/<(tg-emoji|tg-spoiler|b|i|u|s|a|code|blockquote)\b/i.test(clean)) insertHtml(nodesToEditorHtml(parseTgHtml(clean)));
              else document.execCommand('insertText', false, clean);
              emit();
            }}
          />
        )}
        <div className="ed-foot">
          <span className={limit !== null && len > limit ? 'bad' : 'muted'}>{limit === null ? len : `${len} / ${limit}`}</span>
          {!singleLine && <span className="muted">Ctrl+B/I/U — оформление · Ctrl+K — ссылка · выделите текст и нажмите кнопку</span>}
        </div>
      </div>
    </div>
  );
}

// ================================================================ Окно премиум-эмодзи

/** Окно эмодзи: вставьте ссылку на пак t.me/addemoji/… — и эмодзи выбираются кликом. */
export function EmojiPanel({ onPick, premiumOnly = false }: { premiumOnly?: boolean; onPick(e: { id?: string; alt: string }): void }) {
  const { data } = useGet<{ packs: { name: string; title: string; items: { id: string; alt: string }[] }[]; loose: { id: string; alt: string }[]; bot: boolean }>('/admin/emoji');
  const [selectedTab, setTab] = useState<string>('common');
  const [input, setInput] = useState('');
  const { busy, run } = useAct();
  const packs = data?.packs ?? [];
  const tab = premiumOnly && selectedTab === 'common' ? packs[0]?.name ?? 'loose' : selectedTab;
  const current = tab === 'common' ? null : tab === 'loose' ? { items: data?.loose ?? [] } : packs.find((p) => p.name === tab);

  const add = async () => {
    const r = await run(() => post<X>('/admin/emoji', { text: input }), undefined, ['/admin/emoji']);
    if (!r) return;
    setInput('');
    toast(r.addedPacks.length ? `Пак добавлен: ${r.addedPacks.join(', ')}` : `Добавлено эмодзи: ${r.addedIds}`);
    if (r.addedPacks[0]) setTab(r.addedPacks[0]);
    else if (r.addedIds) setTab('loose');
  };

  return (
    <div className="ed-emoji" onMouseDown={(e) => e.target instanceof HTMLElement && e.target.closest('.ed-emoji-grid button,.ed-tabs button') && e.preventDefault()}>
      <form className="ed-emoji-add" onSubmit={(e) => { e.preventDefault(); if (input.trim()) void add(); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ссылка на пак: https://t.me/addemoji/… (или <tg-emoji>, ID)" aria-label="Ссылка на пак премиум-эмодзи" />
        <Btn className="btn-sm" variant="gold" type="submit" disabled={busy || !input.trim()}>Добавить пак</Btn>
      </form>
      <p className="muted" style={{ fontSize: 12, margin: '4px 2px 8px' }}>
        Или перешлите боту сообщение с премиум-эмодзи — они появятся здесь. В посты бота они попадут, только если у бота есть купленный на Fragment юзернейм; иначе заменятся обычными эмодзи.
        {data && !data.bot && <b className="bad"> Бот не настроен — паки загрузятся после подключения бота.</b>}
      </p>
      <div className="ed-tabs" role="tablist">
        {!premiumOnly && <button type="button" role="tab" aria-selected={tab === 'common'} onClick={() => setTab('common')}>Обычные</button>}
        {packs.map((p) => (
          <button key={p.name} type="button" role="tab" aria-selected={tab === p.name} onClick={() => setTab(p.name)} title={p.name}>
            <img src={emojiSrc(p.items[0].id)} alt="" width={18} height={18} /> {p.title}
          </button>
        ))}
        {(data?.loose.length ?? 0) > 0 && <button type="button" role="tab" aria-selected={tab === 'loose'} onClick={() => setTab('loose')}>Мои · {data!.loose.length}</button>}
      </div>
      <div className="ed-emoji-grid">
        {tab === 'common'
          ? COMMON.map((alt) => (
              <button key={alt} type="button" onClick={() => onPick({ alt })} aria-label={`Вставить ${alt}`}>
                <span style={{ fontSize: 22 }}>{alt}</span>
              </button>
            ))
          : current?.items.map((it) => (
              <button key={it.id} type="button" onClick={() => onPick(it)} title={`${it.alt} · ${it.id}`} aria-label={`Вставить премиум-эмодзи ${it.alt}`}>
                <img src={emojiSrc(it.id)} alt={it.alt} width={28} height={28} loading="lazy" />
              </button>
            ))}
        {tab !== 'common' && !current?.items.length && <p className="muted pad">Пусто</p>}
      </div>
      {!premiumOnly && tab !== 'common' && tab !== 'loose' && (
        <div className="row end" style={{ marginTop: 6 }}>
          <Btn className="btn-sm" variant="ghost" disabled={busy} onClick={() => run(() => post('/admin/emoji/remove', { pack: tab }), 'Пак убран', ['/admin/emoji']).then(() => setTab('common'))}>Убрать пак</Btn>
        </div>
      )}
    </div>
  );
}

// ================================================================ Предпросмотр как в Telegram

/** Премиум-эмодзи в предпросмотре; если картинка не загрузилась — обычный эмодзи. */
function EmojiImg({ id, alt }: { id: string; alt: string }) {
  const [bad, setBad] = useState(false);
  return bad ? <span>{alt}</span> : <img src={emojiSrc(id)} alt={alt} className="tg-emoji-inline" onError={() => setBad(true)} />;
}

function renderNodes(nodes: TgNode[], key = 'p'): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}${i}`;
    if (n.t === 'text') return n.v;
    if (n.t === 'emoji') return <EmojiImg key={k} id={n.id} alt={n.alt} />;
    if (n.t === 'a') return <a key={k} href={n.href} target="_blank" rel="noopener noreferrer">{renderNodes(n.c, k)}</a>;
    if (n.t === 'spoiler') return <span key={k} className="tg-spoiler" title="Спойлер">{renderNodes(n.c, k)}</span>;
    const Tag = ({ b: 'b', i: 'i', u: 'u', s: 's', code: 'code', pre: 'pre', quote: 'blockquote' } as const)[n.t];
    return <Tag key={k}>{renderNodes(n.c, k)}</Tag>;
  });
}

export interface PreviewButton {
  text: string;
  url?: string;
  webApp?: boolean;
  path?: string;
  check?: { chatId: string; spins: number };
  style?: 'primary' | 'success' | 'danger';
  emoji?: string;
}

/** Пузырь сообщения Telegram: медиа, текст с разметкой, кнопки. */
export function TgPreview({ html, mediaUrl, mediaType, buttons = [], channel }: { html: string; mediaUrl?: string | null; mediaType?: string | null; buttons?: PreviewButton[][]; channel?: string }) {
  return (
    <div className="tg-chat">
      <div className="tg-bubble">
        {channel && <div className="tg-from">{channel}</div>}
        {mediaUrl && (mediaType === 'VIDEO' ? <video src={mediaUrl} muted loop autoPlay playsInline /> : <img src={mediaUrl} alt="" />)}
        <div className="tg-text">{html ? renderNodes(parseTgHtml(html)) : <span className="muted">Текст сообщения</span>}</div>
        <div className="tg-time">12:00</div>
      </div>
      {buttons.map((row, i) => (
        <div key={i} className="tg-kb">
          {row.map((b, j) => (
            <span key={j} className={`tg-kb-btn${b.style ? ` tg-kb-${b.style}` : ''}`}>
              {b.emoji && <EmojiImg id={b.emoji} alt="" />} {b.text}
              {b.url && <span className="tg-kb-ico">↗</span>}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Строка в разметке Telegram (заголовки в списках админки) — с премиум-эмодзи. */
export function TgInline({ html }: { html: string }) {
  return <>{renderNodes(parseTgHtml(html))}</>;
}

/** Видимый текст без разметки (для подтверждений). */
export const plainOf = (html: string) => html.replace(/<tg-emoji[^>]*>([^<]*)<\/tg-emoji>/g, '$1').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// ================================================================ Кнопки

/** Конструктор кнопок: ссылка / открыть приложение / проверить подписку (+ прокруты). */
export function ButtonsBuilder({ value, onChange, chats, disabled, invite }: { value: PreviewButton[][]; onChange(v: PreviewButton[][]): void; chats: X[]; disabled?: boolean; /** Кнопка «Пригласить друга» с личной ссылкой (только для приветствия). */ invite?: boolean }) {
  const [kind, setKind] = useState<'app' | 'url' | 'check' | 'invite'>('app');
  const [style, setStyle] = useState<'' | 'primary' | 'success' | 'danger'>('');
  const [emoji, setEmoji] = useState<{ id: string; alt: string } | null>(null);
  const [pick, setPick] = useState(false);
  const [text, setText] = useState('');
  const [url, setUrl] = useState('https://');
  const [path, setPath] = useState('/');
  const [chatId, setChatId] = useState('');
  const [spins, setSpins] = useState(1);
  const [toRow, setToRow] = useState<number>(-1);
  const ok = text.trim() && (kind === 'app' || kind === 'invite' || (kind === 'url' && /^https:\/\/.+/.test(url)) || (kind === 'check' && chatId));
  const add = () => {
    const look = { ...(style ? { style } : {}), ...(emoji ? { emoji: emoji.id } : {}) };
    const btn: X = kind === 'app' ? { text: text.trim(), webApp: true, ...(path !== '/' ? { path } : {}), ...look } : kind === 'url' ? { text: text.trim(), url, ...look } : kind === 'invite' ? { text: text.trim(), url: 'https://t.me/share/url?url={refLink}&text=Крути колесо и забирай подарки Telegram', ...look } : { text: text.trim(), check: { chatId, spins }, ...look };
    if (toRow >= 0 && value[toRow] && value[toRow].length < 4) onChange(value.map((r, i) => (i === toRow ? [...r, btn] : r)));
    else onChange([...value, [btn]]);
    setText('');
    setEmoji(null);
  };
  const del = (r: number, c: number) => onChange(value.map((row, i) => (i === r ? row.filter((_, j) => j !== c) : row)).filter((row) => row.length));
  return (
    <div className="bb">
      {value.map((row, r) => (
        <div key={r} className="bb-row">
          {row.map((b, c) => (
            <span key={c} className="chipx">
              {b.emoji && <EmojiImg id={b.emoji} alt="" />}{b.text}
              {b.style && <span className={`dot-${b.style}`} aria-label={{ primary: 'синяя', success: 'зелёная', danger: 'красная' }[b.style]} />}
              <small className="muted">{b.check ? ` · подписка ${b.check.chatId}${b.check.spins ? ` +${b.check.spins}` : ''}` : b.webApp ? ' · приложение' : ' · ссылка'}</small>
              {!disabled && <button type="button" aria-label={`Удалить кнопку ${b.text}`} onClick={() => del(r, c)}>×</button>}
            </span>
          ))}
        </div>
      ))}
      {!disabled && (
        <div className="bb-add">
          <div className="opts2" role="group" aria-label="Тип кнопки">
            {([['app', 'Открыть приложение', 'колесо или раздел'], ['url', 'Ссылка', 'канал, сайт, пост'], ['check', 'Проверить подписку', 'бот проверит и даст прокруты'], ...(invite ? [['invite', 'Пригласить друга', 'личная реф-ссылка']] as const : [])] as const).map(([k, t, s]) => (
              <button key={k} type="button" className="opt2" aria-pressed={kind === k} onClick={() => setKind(k)}>{t}<small>{s}</small></button>
            ))}
          </div>
          <div className="grid-2" style={{ marginTop: 10 }}>
            <div className="field"><label htmlFor="bb-t">Текст кнопки</label><input id="bb-t" value={text} maxLength={64} onChange={(e) => setText(e.target.value)} placeholder={kind === 'check' ? '✅ Проверить подписку' : kind === 'app' ? '🎡 Крутить колесо' : 'Подписаться'} /></div>
            {kind === 'url' && <div className="field"><label htmlFor="bb-u">Ссылка</label><input id="bb-u" type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></div>}
            {kind === 'app' && (
              <div className="field"><label htmlFor="bb-p">Куда открыть</label>
                <select id="bb-p" value={path} onChange={(e) => setPath(e.target.value)}>
                  <option value="/">Колесо</option><option value="/?tab=giveaways">Розыгрыши</option><option value="/?tab=tasks">Задания</option><option value="/?tab=friends">Друзья</option><option value="/?tab=inventory">Инвентарь</option>
                </select>
              </div>
            )}
            {kind === 'check' && (
              <>
                <div className="field"><label htmlFor="bb-c">Канал</label>
                  <select id="bb-c" value={chatId} onChange={(e) => setChatId(e.target.value)}>
                    <option value="">— выберите канал бота —</option>
                    {chats.filter((c) => c.botStatus === 'administrator').map((c) => <option key={c.chatId} value={c.username ? `@${c.username}` : c.chatId}>{c.title}{c.username ? ` (@${c.username})` : ''}</option>)}
                  </select>
                </div>
                <div className="field"><label htmlFor="bb-s">Прокрутов за подписку</label><input id="bb-s" type="number" min={0} max={100} value={spins} onChange={(e) => setSpins(Math.max(0, Number(e.target.value) || 0))} /></div>
              </>
            )}
          </div>
          <div className="grid-2">
            <div className="field"><label>Цвет кнопки</label>
              <div className="row" role="group" aria-label="Цвет кнопки">
                {([['', 'Обычная'], ['primary', 'Синяя'], ['success', 'Зелёная'], ['danger', 'Красная']] as const).map(([v, t]) => (
                  <button key={v} type="button" className={`opt2 color-opt${v ? ` color-${v}` : ''}`} aria-pressed={style === v} onClick={() => setStyle(v)}>{t}</button>
                ))}
              </div>
            </div>
            <div className="field"><label>Эмодзи на кнопке</label>
              <div className="row">
                <Btn className="btn-sm" onClick={() => setPick((v) => !v)}>{emoji ? <><EmojiImg id={emoji.id} alt={emoji.alt} /> Сменить</> : '😀 Выбрать премиум-эмодзи'}</Btn>
                {emoji && <Btn className="btn-sm" variant="ghost" onClick={() => setEmoji(null)}>Убрать</Btn>}
              </div>
            </div>
          </div>
          {pick && <EmojiPanel onPick={(x) => { if (x.id) setEmoji({ id: x.id, alt: x.alt }); else setText((t) => `${x.alt} ${t}`.trim()); setPick(false); }} />}
          <p className="muted" style={{ fontSize: 12, margin: '0 0 8px' }}>Цвет и премиум-эмодзи на кнопках — новые возможности Telegram. Эмодзи на кнопке видно в личке, если у владельца бота есть Telegram Premium; иначе кнопка придёт без него.</p>
          <div className="row">
            <select value={toRow} onChange={(e) => setToRow(Number(e.target.value))} aria-label="В какой ряд" style={{ width: 'auto' }}>
              <option value={-1}>Новый ряд</option>
              {value.map((_, i) => <option key={i} value={i}>В ряд {i + 1}</option>)}
            </select>
            <Btn variant="gold" disabled={!ok} onClick={add}><Icon name="plus" size={15} />Добавить кнопку</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

// ================================================================ Каналы бота и медиа

export function useBotChats() {
  return useGet<X[]>('/admin/chats');
}

/** Выбор каналов бота (чипы) + добавление по @username. */
export function ChatPicker({ value, onChange, chats, label = 'Каналы' }: { value: string[]; onChange(v: string[]): void; chats: X[]; label?: string }) {
  const [ref, setRef] = useState('');
  const { busy, run } = useAct();
  const keyOf = (c: X) => (c.username ? `@${c.username}` : c.chatId);
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  const posting = chats.filter((c) => c.botStatus === 'administrator' && c.canPost);
  return (
    <div className="field">
      <label>{label}</label>
      <div className="row">
        {posting.map((c) => (
          <button key={c.chatId} type="button" className="opt2 chat-opt" aria-pressed={value.includes(keyOf(c))} onClick={() => toggle(keyOf(c))}>
            {c.title}
            <small>{c.username ? `@${c.username}` : 'закрытый'}{c.type !== 'channel' ? ' · группа' : ''}</small>
          </button>
        ))}
        {!posting.length && <span className="muted">Бот пока не админ ни в одном канале. Добавьте бота в администраторы канала — он появится здесь сам.</span>}
      </div>
      <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); void run(() => post('/admin/chats', { chatId: ref.trim() }), 'Канал добавлен', ['/admin/chats']).then(() => setRef('')); }}>
        <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="@channel — если канала нет в списке" aria-label="Добавить канал по @username" style={{ flex: 1, minWidth: 180 }} />
        <Btn className="btn-sm" type="submit" disabled={busy || ref.trim().length < 3}>Найти</Btn>
      </form>
    </div>
  );
}

export function MediaPicker({ url, type, onChange, folder, disabled }: { url: string | null; type: string | null; onChange(url: string | null, type: 'PHOTO' | 'VIDEO' | 'ANIMATION' | null): void; folder: 'broadcasts' | 'giveaways' | 'banners'; disabled?: boolean }) {
  const { busy, run } = useAct();
  const pick = async (f: File) => {
    const t = f.type === 'image/gif' ? 'ANIMATION' : f.type.startsWith('video/') ? 'VIDEO' : 'PHOTO';
    const u = await run(() => upload(f, folder), 'Файл загружен');
    if (u) onChange(u, t);
  };
  return (
    <div className="dropzone">
      <div className="prev">{url ? type === 'VIDEO' ? <video src={url} muted loop autoPlay playsInline /> : <img src={url} alt="" /> : <Icon name="image" size={28} />}</div>
      <div>
        <b>{url ? ({ PHOTO: 'Фото', VIDEO: 'Видео', ANIMATION: 'GIF' } as Record<string, string>)[type ?? 'PHOTO'] : 'Без медиа'}</b>
        <div className="muted" style={{ fontSize: 12, margin: '2px 0 8px' }}>Фото, GIF или видео до 20 МБ · подпись к медиа — до 1024 символов</div>
        <div className="row">
          <label className="btn btn-sm" aria-disabled={disabled || busy}>
            <Icon name="upload" size={15} />{url ? 'Заменить' : 'Загрузить'}
            <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" style={{ display: 'none' }} disabled={disabled || busy} onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
          </label>
          {url && !disabled && <Btn className="btn-sm" variant="danger" onClick={() => onChange(null, null)} aria-label="Убрать медиа"><Icon name="trash" size={15} /></Btn>}
        </div>
      </div>
    </div>
  );
}
