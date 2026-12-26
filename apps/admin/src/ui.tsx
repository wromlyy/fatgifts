import { useEffect, useId, useRef, useState, type ReactNode, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes, type ButtonHTMLAttributes } from 'react';
import { registerConfirm } from './api';
export { Icon } from './icons';
export type { IconName } from './icons';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Card({ title, actions, children, className }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Btn({ variant = 'glass', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'gold' | 'glass' | 'danger' | 'ghost' | 'tint' }) {
  return <button type="button" className={cx('btn', `btn-${variant}`, className)} {...rest} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function Input({ label, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return <Field label={label} hint={hint}>{(id) => <input id={id} {...rest} />}</Field>;
}

export function NumberInput({ label, value, onChange, hint, min, step }: { label: string; value: number | null | undefined; onChange(v: number | null): void; hint?: string; min?: number; step?: number }) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <input id={id} type="number" inputMode="numeric" value={value ?? ''} min={min} step={step ?? 1} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />}
    </Field>
  );
}

/**
 * Поле «Шанс, %»: показывает и принимает проценты (0–100, шаг 0.0001), наружу отдаёт целое число
 * в миллионных долях (как хранит сервер). Подсказка по умолчанию — «≈ 1 из N прокрутов».
 */
export function PercentInput({ label, value, onChange, hint, maxPercent = 100 }: { label: string; value: number | null | undefined; onChange(ppm: number): void; hint?: string; maxPercent?: number }) {
  const ppm = Math.max(0, Math.round(value ?? 0));
  const [text, setText] = useState(() => String(ppm / 10_000));
  useEffect(() => {
    if (Math.round(Number(text.replace(',', '.')) * 10_000) !== ppm) setText(String(ppm / 10_000));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ppm]);
  const auto = ppm <= 0 ? 'Не выпадает' : ppm >= 1_000_000 ? 'Выпадает всегда' : `≈ 1 из ${Math.round(1_000_000 / ppm).toLocaleString('ru-RU')} прокрутов`;
  return (
    <Field label={label} hint={hint ? `${auto}. ${hint}` : auto}>
      {(id) => (
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            const next = e.target.value;
            if (!/^\d*(?:[.,]\d{0,4})?$/.test(next)) return;
            setText(next);
            const n = Number(next.replace(',', '.'));
            if (Number.isFinite(n)) onChange(Math.round(Math.min(maxPercent, Math.max(0, n)) * 10_000));
          }}
          onBlur={() => setText(String(ppm / 10_000).replace('.', ','))}
        />
      )}
    </Field>
  );
}

export function Select({ label, options, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: [string, string][] }) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} {...rest}>
          {options.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function TextArea({ label, hint, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }) {
  return <Field label={label} hint={hint}>{(id) => <textarea id={id} {...rest} />}</Field>;
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/** Переключатель iOS. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange(v: boolean): void; label: string }) {
  return <button type="button" className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Badge({ tone = 'muted', children }: { tone?: 'gold' | 'ok' | 'bad' | 'ice' | 'muted'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export const STATUS_TONE: Record<string, 'gold' | 'ok' | 'bad' | 'ice' | 'muted'> = {
  PENDING: 'muted', PROCESSING: 'ice', SENT: 'gold', RECEIVED: 'ok', REJECTED: 'bad', FAILED: 'bad',
  PAID: 'ok', ACTIVE: 'ok', SUSPICIOUS: 'gold', RESTRICTED: 'bad', BANNED: 'bad',
  QUALIFIED: 'ice', REWARDED: 'ok', DRAFT: 'muted', SCHEDULED: 'ice', RUNNING: 'gold', PAUSED: 'muted', DONE: 'ok', CANCELLED: 'bad',
  OPEN: 'gold', ANSWERED: 'ok', CLOSED: 'muted', CONNECTED: 'ok', ERROR: 'bad', DISCONNECTED: 'muted',
};

/** Русские подписи статусов и назначений для таблиц. */
export const STATUS_RU: Record<string, string> = {
  PENDING: 'Ожидает', PROCESSING: 'В обработке', SENT: 'Отправлено', RECEIVED: 'Получено', REJECTED: 'Отклонено', FAILED: 'Ошибка',
  PAID: 'Оплачен', ACTIVE: 'Активен', SUSPICIOUS: 'Подозрительный', RESTRICTED: 'Ограничен', BANNED: 'Забанен',
  QUALIFIED: 'Квалифицирован', REWARDED: 'Награда выдана', DRAFT: 'Черновик', SCHEDULED: 'Запланирована', RUNNING: 'Идёт', PAUSED: 'Пауза', DONE: 'Завершена', CANCELLED: 'Отменена',
  OPEN: 'Открыто', ANSWERED: 'Отвечено', CLOSED: 'Закрыто', CONNECTED: 'Подключён', ERROR: 'Ошибка', DISCONNECTED: 'Отключён',
  SPIN_PACKAGE: 'Пакет прокрутов', BALANCE_TOPUP: 'Пополнение баланса', TOPUP_EXCHANGE: 'Доплата за подарок', PROMO_BUNDLE: 'Акционный набор',
};
export const ru = (v: string | null | undefined) => (v ? STATUS_RU[v] ?? v : '—');

/** Бейдж статуса: цвет из STATUS_TONE, текст по-русски. */
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status]}>{ru(status)}</Badge>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-v">{value}</div>
      <div className="stat-l">{label}</div>
      {sub && <div className="stat-s">{sub}</div>}
    </div>
  );
}

export interface Column<T> {
  key: string;
  title: string;
  render(row: T): ReactNode;
  align?: 'right';
}

export function Table<T>({ rows, columns, rowKey, onRow, empty = 'Нет данных', selectable, selected, onSelect }: { rows: T[] | undefined; columns: Column<T>[]; rowKey(r: T): string; onRow?(r: T): void; empty?: string; selectable?: boolean; selected?: Set<string>; onSelect?(s: Set<string>): void }) {
  if (!rows) return <div className="skeleton" style={{ height: 120 }} />;
  if (!rows.length) return <p className="muted pad">{empty}</p>;
  const toggle = (k: string) => {
    const s = new Set(selected);
    if (s.has(k)) s.delete(k);
    else s.add(k);
    onSelect?.(s);
  };
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {selectable && (
              <th>
                <input type="checkbox" aria-label="Выбрать все" checked={rows.length > 0 && rows.every((r) => selected?.has(rowKey(r)))} onChange={(e) => onSelect?.(new Set(e.target.checked ? rows.map(rowKey) : []))} />
              </th>
            )}
            {columns.map((c) => (
              <th key={c.key} className={c.align === 'right' ? 'r' : undefined}>
                {c.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className={onRow ? 'clickable' : undefined} onClick={onRow ? () => onRow(r) : undefined}>
              {selectable && (
                <td onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label="Выбрать" checked={selected?.has(rowKey(r)) ?? false} onChange={() => toggle(rowKey(r))} />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key} className={c.align === 'right' ? 'r' : undefined}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ open, title, onClose, children, wide }: { open: boolean; title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const back = document.activeElement as HTMLElement | null;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    return () => {
      if (!open) back?.focus?.();
    };
  }, [open]);
  return (
    <dialog ref={ref} className={cx('modal', wide && 'modal-wide')} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      {open && (
        <div className="modal-body">
          <div className="card-head">
            <h2>{title}</h2>
            <button type="button" className="btn btn-ghost" aria-label="Закрыть" onClick={onClose}>
              ✕
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** Диалог подтверждения критичных операций (без пароля: доступ уже подтверждён Telegram). */
export function ConfirmHost() {
  const [req, setReq] = useState<{ title: string; resolve(v: boolean): void } | null>(null);
  useEffect(() => {
    registerConfirm((title) => new Promise((resolve) => setReq({ title, resolve })));
  }, []);
  const done = (v: boolean) => {
    req?.resolve(v);
    setReq(null);
  };
  return (
    <Modal open={Boolean(req)} title="Подтвердите операцию" onClose={() => done(false)}>
      <p className="muted">{req?.title}</p>
      <div className="row end">
        <Btn onClick={() => done(false)}>Отмена</Btn>
        <Btn variant="gold" onClick={() => done(true)} autoFocus>
          Подтвердить
        </Btn>
      </div>
    </Modal>
  );
}

export function Toast({ msg }: { msg: { text: string; bad?: boolean } | null }) {
  return (
    <div className="toast-wrap" aria-live="polite">
      {msg && <div className={cx('toast', msg.bad && 'toast-bad')}>{msg.text}</div>}
    </div>
  );
}

/** Простая столбчатая диаграмма (SVG) для рядов дашборда. */
export function Bars({ data, label, color = 'var(--c-gold)' }: { data: { x: string; y: number }[]; label: string; color?: string }) {
  const max = Math.max(1, ...data.map((d) => d.y));
  const w = 100 / Math.max(1, data.length);
  return (
    <figure className="bars">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`${label}: ${data.map((d) => `${d.x} — ${d.y}`).join(', ')}`}>
        {data.map((d, i) => {
          const h = (d.y / max) * 36;
          return <rect key={d.x} x={i * w + w * 0.15} y={40 - h} width={w * 0.7} height={h} rx={0.8} fill={color} opacity={0.85} />;
        })}
      </svg>
      <figcaption>
        <span>{label}</span>
        <span className="muted">макс. {max.toLocaleString('ru-RU')}</span>
      </figcaption>
    </figure>
  );
}

export { cx };
