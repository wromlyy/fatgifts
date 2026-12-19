/**
 * Telegram HTML (parse_mode=HTML) — общий формат текстов: описания розыгрышей, рассылки,
 * посты в каналы. Один парсер для сервера (очистка перед сохранением и отправкой),
 * админки (редактор) и Mini App (безопасный рендер без innerHTML).
 *
 * Поддерживается всё, что умеет Telegram: <b> <i> <u> <s> <tg-spoiler> <a href> <code> <pre>
 * <blockquote> (в т.ч. expandable) и премиум-эмодзи <tg-emoji emoji-id="…">🎁</tg-emoji>.
 * Остальные теги отбрасываются (текст внутри сохраняется), атрибуты не переносятся.
 */
export type TgMark = 'b' | 'i' | 'u' | 's' | 'spoiler' | 'code' | 'pre' | 'quote';
export type TgNode =
  | { t: 'text'; v: string }
  | { t: 'emoji'; id: string; alt: string }
  | { t: 'a'; href: string; c: TgNode[] }
  | { t: TgMark; c: TgNode[] };

const TAGS: Record<string, TgMark | 'a' | 'emoji' | 'br'> = {
  b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's',
  'tg-spoiler': 'spoiler', code: 'code', pre: 'pre', blockquote: 'quote', a: 'a', 'tg-emoji': 'emoji', br: 'br',
};
const TO_TAG: Record<TgMark, string> = { b: 'b', i: 'i', u: 'u', s: 's', spoiler: 'tg-spoiler', code: 'code', pre: 'pre', quote: 'blockquote' };

export const EMOJI_ID = /^\d{5,25}$/;
const SAFE_HREF = /^(https?:\/\/|tg:\/\/)[^\s"<>]{1,2000}$/i;

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}
export const escapeTg = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => escapeTg(s).replace(/"/g, '&quot;');

function attr(raw: string, name: string): string | null {
  const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(raw);
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : null;
}

/** Разбор Telegram HTML в дерево. Терпим к незакрытым и лишним тегам. */
export function parseTgHtml(html: string): TgNode[] {
  const root: TgNode[] = [];
  const stack: { kind: string; node: TgNode | null; children: TgNode[] }[] = [{ kind: 'root', node: null, children: root }];
  const top = () => stack[stack.length - 1];
  let last = '';
  const pushText = (v: string) => {
    if (!v) return;
    const kids = top().children;
    const prev = kids[kids.length - 1];
    if (prev && prev.t === 'text') prev.v += v;
    else kids.push({ t: 'text', v });
    last = v[v.length - 1];
  };
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+)|(<)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[4] !== undefined || m[5] !== undefined) {
      pushText(decode(m[4] ?? '<'));
      continue;
    }
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    let kind: string | undefined = TAGS[name];
    if (name === 'span' && /tg-spoiler/.test(m[3])) kind = 'spoiler';
    if (name === 'p' || name === 'div') {
      // Блоки из редактора и вставленного текста → перенос строки перед новым блоком.
      if (!closing && last && last !== '\n') pushText('\n');
      continue;
    }
    if (!kind) continue;
    if (kind === 'br') {
      pushText('\n');
      continue;
    }
    if (closing) {
      const idx = stack.map((s) => s.kind).lastIndexOf(kind);
      if (idx > 0) stack.length = idx;
      continue;
    }
    let node: TgNode;
    if (kind === 'a') {
      const href = attr(m[3], 'href') ?? '';
      if (!SAFE_HREF.test(href)) {
        stack.push({ kind, node: null, children: top().children }); // ссылка без адреса — оставляем текст
        continue;
      }
      node = { t: 'a', href, c: [] };
    } else if (kind === 'emoji') {
      const id = attr(m[3], 'emoji-id') ?? '';
      if (!EMOJI_ID.test(id)) {
        stack.push({ kind, node: null, children: top().children });
        continue;
      }
      node = { t: 'emoji', id, alt: '' };
    } else node = { t: kind as TgMark, c: [] };
    top().children.push(node);
    if (/\/\s*$/.test(m[3])) continue; // самозакрывающийся
    stack.push({ kind, node, children: node.t === 'emoji' ? [] : (node as { c: TgNode[] }).c });
    if (node.t === 'emoji') {
      // Содержимое <tg-emoji> — обычный эмодзи-заменитель.
      const end = html.toLowerCase().indexOf('</tg-emoji>', re.lastIndex);
      const inner = end >= 0 ? html.slice(re.lastIndex, end) : '';
      node.alt = decode(inner.replace(/<[^>]*>/g, '')).trim() || '⭐';
      last = node.alt;
      if (end >= 0) re.lastIndex = end + '</tg-emoji>'.length;
      stack.pop();
    }
  }
  return root;
}

/** Обратно в Telegram HTML. customEmoji=false — премиум-эмодзи заменяются обычными. */
export function toTgHtml(nodes: TgNode[], opts: { customEmoji?: boolean } = {}): string {
  const ce = opts.customEmoji !== false;
  const out: string[] = [];
  for (const n of nodes) {
    if (n.t === 'text') out.push(escapeTg(n.v));
    else if (n.t === 'emoji') out.push(ce ? `<tg-emoji emoji-id="${n.id}">${escapeTg(n.alt || '⭐')}</tg-emoji>` : escapeTg(n.alt || '⭐'));
    else if (n.t === 'a') out.push(`<a href="${escAttr(n.href)}">${toTgHtml(n.c, opts)}</a>`);
    else {
      const inner = toTgHtml(n.c, opts);
      if (inner) out.push(`<${TO_TAG[n.t]}>${inner}</${TO_TAG[n.t]}>`);
    }
  }
  return out.join('');
}

/** Очистка произвольного ввода до допустимого Telegram HTML. */
export const sanitizeTgHtml = (html: string, opts?: { customEmoji?: boolean }) => toTgHtml(parseTgHtml(html), opts).replace(/\n{3,}/g, '\n\n').trim();

export function tgPlainText(nodes: TgNode[]): string {
  return nodes.map((n) => (n.t === 'text' ? n.v : n.t === 'emoji' ? n.alt : tgPlainText(n.c))).join('');
}

/** Длина текста так, как её считает Telegram (без разметки): лимиты 4096 / 1024 для подписи. */
export const tgTextLength = (html: string) => tgPlainText(parseTgHtml(html)).length; // UTF-16, как считает Telegram

export function tgEmojiIds(html: string): string[] {
  const ids = new Set<string>();
  const walk = (ns: TgNode[]) => ns.forEach((n) => (n.t === 'emoji' ? ids.add(n.id) : n.t !== 'text' && walk(n.c)));
  walk(parseTgHtml(html));
  return [...ids];
}

/** Старые описания с **жирным** / __курсивом__ / ||спойлером|| → Telegram HTML. */
export function legacyToTgHtml(text: string): string {
  if (/<(b|i|u|s|a|tg-|code|pre|blockquote)/i.test(text)) return text;
  return escapeTg(text)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_]+)__/g, '<i>$1</i>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/\|\|([^|]+)\|\|/g, '<tg-spoiler>$1</tg-spoiler>');
}

/** ID премиум-эмодзи и названия паков из вставленного текста: ссылки t.me/addemoji/…, <tg-emoji>, голые ID. */
export function parseEmojiInput(text: string): { ids: string[]; packs: string[] } {
  const packs = new Set<string>();
  for (const m of text.matchAll(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:addemoji|addstickers)\/([A-Za-z0-9_]{1,64})/g)) packs.add(m[1]);
  const ids = new Set<string>();
  for (const m of text.matchAll(/emoji-id\s*=\s*["']?(\d{5,25})/g)) ids.add(m[1]);
  const rest = text.replace(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/\S+/g, ' ');
  for (const m of rest.matchAll(/(?:^|[^\d])(\d{15,25})(?!\d)/g)) ids.add(m[1]);
  return { ids: [...ids], packs: [...packs] };
}

/**
 * Telegram HTML → текст + entities (обратное к entitiesToTgHtml). Нужен там, где Bot API принимает
 * только entities (например, text_entities в sendGift). Смещения — UTF-16, как считает Telegram.
 */
export function tgHtmlToEntities(html: string): { text: string; entities: TgEntity[] } {
  const TYPE: Record<TgMark, string> = { b: 'bold', i: 'italic', u: 'underline', s: 'strikethrough', spoiler: 'spoiler', code: 'code', pre: 'pre', quote: 'blockquote' };
  const entities: TgEntity[] = [];
  let text = '';
  const walk = (nodes: TgNode[]) => {
    for (const n of nodes) {
      if (n.t === 'text') {
        text += n.v;
      } else if (n.t === 'emoji') {
        const offset = text.length;
        text += n.alt || '⭐';
        entities.push({ type: 'custom_emoji', offset, length: text.length - offset, custom_emoji_id: n.id });
      } else {
        const offset = text.length;
        const at = entities.length;
        walk(n.c);
        const length = text.length - offset;
        if (length > 0) entities.splice(at, 0, n.t === 'a' ? { type: 'text_link', offset, length, url: n.href } : { type: TYPE[n.t], offset, length });
      }
    }
  };
  walk(parseTgHtml(html));
  return { text, entities };
}

export interface TgEntity {
  type: string;
  offset: number;
  length: number;
  url?: string;
  custom_emoji_id?: string;
  language?: string;
}

/**
 * Сообщение Telegram (текст + entities) → Telegram HTML. Нужен, когда админ присылает боту
 * готовый пост со своим оформлением и премиум-эмодзи. Смещения — в UTF-16, как и строки JS.
 */
export function entitiesToTgHtml(text: string, entities: TgEntity[] = [], preserveWhitespace = false): string {
  const WRAP: Record<string, [string, string]> = {
    bold: ['<b>', '</b>'], italic: ['<i>', '</i>'], underline: ['<u>', '</u>'], strikethrough: ['<s>', '</s>'],
    spoiler: ['<tg-spoiler>', '</tg-spoiler>'], code: ['<code>', '</code>'], pre: ['<pre>', '</pre>'],
    blockquote: ['<blockquote>', '</blockquote>'], expandable_blockquote: ['<blockquote>', '</blockquote>'],
  };
  const ok = (e: TgEntity) => WRAP[e.type] || (e.type === 'text_link' && e.url && SAFE_HREF.test(e.url)) || (e.type === 'custom_emoji' && e.custom_emoji_id && EMOJI_ID.test(e.custom_emoji_id));
  const list = entities.filter(ok).sort((a, b) => a.offset - b.offset || b.length - a.length);
  const render = (from: number, to: number, ents: TgEntity[]): string => {
    let out = '';
    let pos = from;
    let i = 0;
    while (i < ents.length) {
      const e = ents[i];
      if (e.offset < pos) {
        i++;
        continue;
      }
      out += escapeTg(text.slice(pos, e.offset));
      const end = Math.min(e.offset + e.length, to);
      const inner: TgEntity[] = [];
      let j = i + 1;
      while (j < ents.length && ents[j].offset < end) {
        if (ents[j].offset + ents[j].length <= end) inner.push(ents[j]);
        j++;
      }
      const body = render(e.offset, end, inner);
      if (e.type === 'custom_emoji') out += `<tg-emoji emoji-id="${e.custom_emoji_id}">${body || '⭐'}</tg-emoji>`;
      else if (e.type === 'text_link') out += `<a href="${escAttr(e.url!)}">${body}</a>`;
      else out += WRAP[e.type][0] + body + WRAP[e.type][1];
      pos = end;
      i = j;
    }
    return out + escapeTg(text.slice(pos, to));
  };
  const html = render(0, text.length, list);
  return preserveWhitespace ? toTgHtml(parseTgHtml(html)) : sanitizeTgHtml(html);
}


/** Разбивает длинный текст на сообщения, сохраняя оформление и целые премиум-эмодзи. */
export function splitTgHtml(html: string, limit = 4096): string[] {
  if (!Number.isInteger(limit) || limit < 2) throw new Error('Message limit must be at least 2');
  const { text, entities } = tgHtmlToEntities(html);
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + limit);
    const emoji = entities.find((e) => e.type === 'custom_emoji' && e.offset < end && e.offset + e.length > end);
    if (emoji && emoji.offset > start) end = emoji.offset;
    // UTF-16: граница сообщения должна проходить между символами.
    if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end]!)) end--;
    const clipped = entities.flatMap((entity) => {
      const from = Math.max(start, entity.offset);
      const to = Math.min(end, entity.offset + entity.length);
      return from < to ? [{ ...entity, offset: from - start, length: to - from }] : [];
    });
    parts.push(entitiesToTgHtml(text.slice(start, end), clipped, true));
    start = end;
  }
  return parts.length ? parts : [''];
}
