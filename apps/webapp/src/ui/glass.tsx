import { forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { X } from '@phosphor-icons/react';
import { haptic } from '../lib/tg';

/**
 * Базовые примитивы в стиле Telegram. Названия (Glass*) сохранены ради совместимости
 * экранов: карточка = секция iOS, модалка = нативный попап, лист = шторка Telegram.
 */
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export const SPRING = { type: 'spring', stiffness: 420, damping: 36, mass: 1 } as const;
export const SPRING_SOFT = { type: 'spring', stiffness: 260, damping: 30 } as const;

export function GlassCard({ className, strong: _strong, ...rest }: HTMLAttributes<HTMLDivElement> & { strong?: boolean }) {
  return <div className={cx('section', className)} {...rest} />;
}

type Variant = 'gold' | 'glass' | 'ghost' | 'tint';

/** gold — главная синяя кнопка (MainButton), glass — серая, tint — синяя полупрозрачная. */
export const GlassButton = forwardRef<
  HTMLButtonElement,
  Omit<HTMLMotionProps<'button'>, 'children'> & { variant?: Variant; size?: 'md' | 'lg' | 'sm'; children?: ReactNode; shimmer?: boolean; pulse?: boolean }
>(function GlassButton({ variant = 'glass', size = 'md', className, shimmer: _s, pulse: _p, onClick, disabled, children, ...rest }, ref) {
  const reduce = useReducedMotion();
  const sizes = { sm: 'min-h-[44px] px-3.5 text-[15px]', md: 'min-h-[50px] px-4 text-[16px]', lg: 'min-h-[54px] px-6 text-[17px]' };
  const tone = { gold: 'btn-primary', glass: 'btn-gray', ghost: 'btn-ghost', tint: 'btn-tint' }[variant];
  return (
    <motion.button
      ref={ref}
      type="button"
      whileTap={disabled || reduce ? undefined : { scale: 0.97 }}
      transition={SPRING}
      disabled={disabled}
      onClick={(e) => {
        if (!disabled) haptic.light();
        onClick?.(e);
      }}
      className={cx('btn', tone, sizes[size], className)}
      {...rest}
    >
      {children}
    </motion.button>
  );
});

function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<Element | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      returnTo.current = document.activeElement;
      try {
        d.showModal();
      } catch {
        d.setAttribute('open', '');
      }
    }
    return () => {
      if (d.open) d.close();
      (returnTo.current as HTMLElement | null)?.focus?.();
    };
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const cancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    d.addEventListener('cancel', cancel);
    return () => d.removeEventListener('cancel', cancel);
  }, [onClose]);
  return ref;
}

const dialogBase = 'm-0 max-h-none max-w-none border-0 bg-transparent p-0 text-ink backdrop:bg-[rgba(0,0,0,0.6)]';

interface ModalProps {
  open: boolean;
  onClose(): void;
  title: string;
  hideTitle?: boolean;
  children: ReactNode;
  className?: string;
}

/** Попап по центру, как showPopup в Telegram. */
export function GlassModal({ open, onClose, title, hideTitle, children, className }: ModalProps) {
  return <AnimatePresence>{open && <ModalInner onClose={onClose} title={title} hideTitle={hideTitle} className={className}>{children}</ModalInner>}</AnimatePresence>;
}

function ModalInner({ onClose, title, hideTitle, children, className }: Omit<ModalProps, 'open'>) {
  const ref = useDialog(true, onClose);
  const reduce = useReducedMotion();
  return (
    <dialog ref={ref} aria-label={title} className={cx(dialogBase, 'fixed inset-0 flex h-full w-full items-center justify-center p-5')} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.05 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        className={cx('w-full max-w-[340px] overflow-hidden rounded-[18px] bg-[#2c2c2e] p-5', className)}
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <h2 className={cx('text-[17px] font-semibold leading-tight', hideTitle && 'sr-only')}>{title}</h2>
          <CloseButton onClose={onClose} className={hideTitle ? 'ml-auto' : ''} />
        </div>
        {children}
      </motion.div>
    </dialog>
  );
}

/** Нижняя шторка Telegram. */
export function GlassSheet({ open, onClose, title, children, className }: ModalProps) {
  return <AnimatePresence>{open && <SheetInner onClose={onClose} title={title} className={className}>{children}</SheetInner>}</AnimatePresence>;
}

function SheetInner({ onClose, title, children, className }: Omit<ModalProps, 'open'>) {
  const ref = useDialog(true, onClose);
  const reduce = useReducedMotion();
  return (
    <dialog ref={ref} aria-label={title} className={cx(dialogBase, 'fixed inset-0 flex h-full w-full items-end justify-center')} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div
        initial={reduce ? { opacity: 0 } : { y: '100%' }}
        animate={reduce ? { opacity: 1 } : { y: 0 }}
        exit={reduce ? { opacity: 0 } : { y: '100%' }}
        transition={SPRING}
        drag={reduce ? false : 'y'}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 120 || info.velocity.y > 600) onClose();
        }}
        className={cx('flex max-h-[90svh] w-full max-w-[540px] flex-col rounded-t-[22px] bg-[#1c1c1e] px-4 pt-2', className)}
        style={{ paddingBottom: 'calc(var(--safe-bottom) + 20px)' }}
      >
        <div aria-hidden className="mx-auto mb-2 h-[5px] w-9 rounded-full bg-[#48484a]" />
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-[19px] font-bold">{title}</h2>
          <CloseButton onClose={onClose} />
        </div>
        <div className="-mx-1 overflow-y-auto px-1">{children}</div>
      </motion.div>
    </dialog>
  );
}

function CloseButton({ onClose, className }: { onClose(): void; className?: string }) {
  return (
    <button type="button" onClick={onClose} aria-label="Закрыть" className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 text-[#e5e5ea]', className)}>
      <X size={18} weight="bold" />
    </button>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('skeleton', className)} />;
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="sec-hd">
      <h2>{children}</h2>
      {aside}
    </div>
  );
}

export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} className={cx('grid h-11 w-11 place-items-center rounded-full bg-[#2c2c2e]', className)} {...rest}>
      {children}
    </button>
  );
}

export { cx };
