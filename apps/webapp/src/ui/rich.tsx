import { useState, type ReactNode } from 'react';
import { legacyToTgHtml, parseTgHtml, type TgNode } from '@fw/shared';
import { demoMode } from '../lib/api';
import { openTgLink } from '../lib/tg';

/** Картинка премиум-эмодзи (бот получает её у Telegram); при ошибке — обычный эмодзи-заменитель. */
export function TgEmoji({ id, alt, size = '1.2em' }: { id: string; alt: string; size?: number | string }) {
  const [failed, setFailed] = useState(demoMode);
  if (failed) return <span aria-hidden>{alt}</span>;
  return (
    <img
      src={`/api/emoji/${id}`}
      alt={alt}
      onError={() => setFailed(true)}
      style={{ width: size, height: size, display: 'inline-block', verticalAlign: '-0.22em', objectFit: 'contain' }}
      draggable={false}
    />
  );
}

function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={open ? undefined : 'Спойлер — нажмите, чтобы показать'}
      onClick={() => setOpen(true)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpen(true)}
      className="tg-spoiler"
      data-open={open || undefined}
    >
      {children}
    </span>
  );
}

function render(nodes: TgNode[], key = 'r'): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    switch (n.t) {
      case 'text':
        return n.v;
      case 'emoji':
        return <TgEmoji key={k} id={n.id} alt={n.alt} />;
      case 'b':
        return <b key={k}>{render(n.c, k)}</b>;
      case 'i':
        return <i key={k}>{render(n.c, k)}</i>;
      case 'u':
        return <u key={k}>{render(n.c, k)}</u>;
      case 's':
        return <s key={k}>{render(n.c, k)}</s>;
      case 'spoiler':
        return <Spoiler key={k}>{render(n.c, k)}</Spoiler>;
      case 'code':
        return <code key={k} className="rounded bg-[var(--btn-tint)] px-1 font-mono text-[0.92em]">{render(n.c, k)}</code>;
      case 'pre':
        return <pre key={k} className="my-1 overflow-x-auto rounded-[10px] bg-[var(--btn-tint)] p-2.5 font-mono text-[13px]">{render(n.c, k)}</pre>;
      case 'quote':
        return <blockquote key={k} className="my-1.5 rounded-r-[8px] border-l-[3px] border-[var(--link)] bg-[var(--btn-tint)] py-1 pl-2.5 pr-2">{render(n.c, k)}</blockquote>;
      case 'a':
        return (
          <a key={k} href={n.href} onClick={(e) => { e.preventDefault(); openTgLink(n.href); }} className="font-semibold text-[var(--link)] underline">
            {render(n.c, k)}
          </a>
        );
      default:
        return null;
    }
  });
}

/** Безопасный рендер текста в разметке Telegram (без innerHTML). Старые описания с **…** тоже понимает. */
export function renderRich(text: string): ReactNode[] {
  return render(parseTgHtml(legacyToTgHtml(text)));
}
