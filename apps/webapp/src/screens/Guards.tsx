import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowSquareOut, CheckCircle, ShieldCheck } from '@phosphor-icons/react';
import type { CaptchaChallengeDto, ChannelGateDto, MeDto } from '@fw/shared';
import { GlassButton, GlassModal, GlassSheet, Skeleton, cx } from '../ui/glass';
import { post } from '../lib/api';
import { haptic, openTgLink } from '../lib/tg';
import { setMe } from '../hooks';
import { errorText, useApp } from '../store';
import { countdown } from '../lib/format';

const svgSrc = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

declare global {
  interface Window {
    turnstile?: { render(el: HTMLElement, opts: { sitekey: string; callback(token: string): void; 'error-callback'(): void; theme: string }): string };
  }
}

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('turnstile'));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error('turnstile timeout')), 6000);
  });
}

/** Повторная капча в Mini App. Открывается из guarded() при CAPTCHA_REQUIRED. */
export function CaptchaModal() {
  const request = useApp((s) => s.captcha);
  const close = useApp((s) => s.closeCaptcha);
  const onClose = useCallback(() => close(false), [close]);
  return (
    <GlassModal open={Boolean(request)} onClose={onClose} title="Проверка">
      {request && <CaptchaBody reason={request.reason} onDone={() => close(true)} />}
    </GlassModal>
  );
}

function CaptchaBody({ reason, onDone }: { reason: string; onDone(): void }) {
  const id = useId();
  const [ch, setCh] = useState<CaptchaChallengeDto | null>(null);
  const [answer, setAnswer] = useState('');
  const [order, setOrder] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const tsRef = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (noTurnstile = false) => {
      setCh(null);
      setAnswer('');
      setOrder([]);
      try {
        setCh(await post<CaptchaChallengeDto>('/captcha/challenge', { reason, noTurnstile }));
      } catch (err) {
        const until = (err as { details?: { until?: string } }).details?.until;
        if (until) setCooldown(new Date(until).getTime());
        setError(errorText(err));
      }
    },
    [reason],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const verify = useCallback(
    async (value: string) => {
      if (!ch) return;
      setBusy(true);
      setError(null);
      try {
        const r = await post<{ ok: boolean; reason?: string; attemptsLeft?: number; cooldownUntil?: string | null; me?: MeDto }>('/captcha/verify', { token: ch.token, answer: value });
        if (r.ok) {
          haptic.success();
          if (r.me) setMe(r.me);
          onDone();
          return;
        }
        haptic.error();
        if (r.cooldownUntil) {
          setCooldown(new Date(r.cooldownUntil).getTime());
          setCh(null);
          setError('Попытки закончились');
        } else if (r.reason === 'TOO_FAST') {
          setError('Слишком быстро. Посмотрите внимательнее и попробуйте ещё раз');
          setCh((c) => c && { ...c, attemptsLeft: r.attemptsLeft ?? c.attemptsLeft });
        } else if (r.attemptsLeft) {
          setError(`Неверно. Осталось попыток: ${r.attemptsLeft}`);
          setCh((c) => c && { ...c, attemptsLeft: r.attemptsLeft! });
          setAnswer('');
          setOrder([]);
        } else {
          setError('Проверка устарела, загружаем новую');
          await load(ch.kind === 'TURNSTILE');
        }
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(false);
      }
    },
    [ch, load, onDone],
  );

  // Turnstile: при сбое загрузки — фолбэк на собственную капчу.
  useEffect(() => {
    if (ch?.kind !== 'TURNSTILE' || !ch.turnstileSiteKey || !tsRef.current) return;
    let cancelled = false;
    loadTurnstile()
      .then(() => {
        if (cancelled || !tsRef.current || !window.turnstile) return;
        window.turnstile.render(tsRef.current, { sitekey: ch.turnstileSiteKey!, theme: 'light', callback: (t) => void verify(t), 'error-callback': () => void load(true) });
      })
      .catch(() => !cancelled && void load(true));
    return () => {
      cancelled = true;
    };
  }, [ch, verify, load]);

  if (cooldown && cooldown > Date.now()) return <Cooldown until={cooldown} onEnd={() => { setCooldown(null); setError(null); void load(); }} />;
  if (!ch) return error ? <p className="text-danger">{error}</p> : <Skeleton className="h-40 w-full" />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!answer.trim()) {
      setError('Введите ответ');
      return;
    }
    void verify(answer.trim());
  };

  return (
    <div>
      <p className="mb-3 flex items-center gap-2 text-[14px] text-muted">
        <ShieldCheck size={18} weight="fill" className="text-[var(--link)]" aria-hidden /> Подтвердите, что вы не бот
      </p>
      {ch.question && <p className="mb-3 font-semibold">{ch.question}</p>}

      {ch.kind === 'TURNSTILE' && <div ref={tsRef} className="min-h-[70px]" />}

      {(ch.kind === 'IMAGE_TEXT' || ch.kind === 'MATH') && (
        <form onSubmit={submit} noValidate>
          {ch.image && <img src={svgSrc(ch.image)} alt="Картинка с проверочным кодом" width={220} height={80} className="mb-3 w-full rounded-[18px] bg-[var(--section)]" />}
          <label htmlFor={id} className="mb-1.5 block text-[14px] font-semibold">
            {ch.kind === 'MATH' ? 'Ответ' : 'Символы с картинки'}
          </label>
          <input
            id={id}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            inputMode={ch.kind === 'MATH' ? 'numeric' : 'text'}
            autoComplete="off"
            autoCapitalize="characters"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-err` : undefined}
            className="field text-[18px] tracking-[0.2em]"
          />
          <GlassButton type="submit" variant="gold" className="mt-3 w-full" disabled={busy}>
            Проверить
          </GlassButton>
        </form>
      )}

      {ch.kind === 'PICK_OBJECT' && ch.options && (
        <div role="group" aria-label={ch.question} className="grid grid-cols-3 gap-2">
          {ch.options.map((o, i) => (
            <button key={o.id} type="button" disabled={busy} onClick={() => verify(o.id)} aria-label={`Вариант ${i + 1}`} className="aspect-square overflow-hidden rounded-[18px] bg-[var(--section)] p-1.5">
              <img src={svgSrc(o.image)} alt="" className="h-full w-full" />
            </button>
          ))}
        </div>
      )}

      {ch.kind === 'BUTTON_ORDER' && ch.buttons && (
        <>
          {ch.image && <img src={svgSrc(ch.image)} alt="Картинка с порядком цифр" width={200} height={70} className="mb-3 w-full rounded-[18px] bg-[var(--section)]" />}
          <div className="grid grid-cols-4 gap-2">
            {ch.buttons.map((b) => {
              const pos = order.indexOf(b.id);
              return (
                <button
                  key={b.id}
                  type="button"
                  disabled={busy || pos >= 0}
                  aria-pressed={pos >= 0}
                  onClick={() => {
                    haptic.tick();
                    const next = [...order, b.id];
                    setOrder(next);
                    if (next.length === ch.buttons!.length) void verify(next.join(','));
                  }}
                  className={cx('min-h-[56px] rounded-[18px] bg-[var(--section)] text-xl font-bold', pos >= 0 && 'opacity-50')}
                >
                  {b.label}
                </button>
              );
            })}
          </div>
          <GlassButton variant="ghost" size="sm" className="mt-2" onClick={() => setOrder([])}>
            Сбросить
          </GlassButton>
        </>
      )}

      <p className="mt-3 min-h-[20px] text-[13px] text-danger" id={`${id}-err`} role="alert">
        {error}
      </p>
      <p className="text-[12px] text-muted">Попыток: {ch.attemptsLeft}</p>
    </div>
  );
}

function Cooldown({ until, onEnd }: { until: number; onEnd(): void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) onEnd();
    }, 1000);
    return () => clearInterval(t);
  }, [until, onEnd]);
  return (
    <div className="text-center">
      <p className="text-muted">Слишком много неудачных попыток. Следующая проверка через</p>
      <p className="fatter mt-2 text-3xl tabular text-[var(--link)]">{countdown(until - now)}</p>
    </div>
  );
}

/** Стеклянный экран обязательных подписок: «Подписаться» и «Проверить». */
export function ChannelGateSheet() {
  const gate = useApp((s) => s.gate);
  const close = useApp((s) => s.closeGate);
  const onClose = useCallback(() => close(false), [close]);
  const [data, setData] = useState<ChannelGateDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    setData(gate?.data ?? null);
    setMsg(null);
  }, [gate]);

  const check = async () => {
    if (!data) return;
    setBusy(true);
    try {
      const r = await post<ChannelGateDto>('/channels/check', { mode: data.mode });
      setData(r);
      if (r.ok) {
        haptic.success();
        close(true);
      } else {
        haptic.warning();
        setMsg('Подписка пока не найдена. Подпишитесь и нажмите «Проверить» ещё раз');
      }
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassSheet open={Boolean(gate)} onClose={onClose} title="Подпишитесь на каналы">
      {data && (
        <>
          <p className="mb-3 text-[14px] text-muted">
            {data.matchMode === 'ALL' ? 'Чтобы продолжить, подпишитесь на все каналы ниже.' : `Чтобы продолжить, подпишитесь хотя бы на ${data.need}.`}
          </p>
          <ul className="grid gap-2.5">
            {data.channels.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-[18px] bg-[var(--section)] px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{c.title}</p>
                  {(c.rewardCoins > 0 || c.rewardSpins > 0) && <p className="text-[13px] text-[var(--star-text)]">Награда: {[c.rewardCoins && `${c.rewardCoins} зв.`, c.rewardSpins && `${c.rewardSpins} прокр.`].filter(Boolean).join(' + ')}</p>}
                </div>
                {c.isMember ? (
                  <CheckCircle size={28} weight="fill" className="text-[#2fbf62]" aria-label="Подписка оформлена" />
                ) : (
                  c.link && (
                    <GlassButton size="sm" variant="tint" onClick={() => openTgLink(c.link!)}>
                      Подписаться <ArrowSquareOut size={14} aria-hidden />
                    </GlassButton>
                  )
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 min-h-[20px] text-[13px] text-muted" aria-live="polite">
            {msg}
          </p>
          <GlassButton variant="gold" className="mt-1 w-full" onClick={check} disabled={busy}>
            {busy ? 'Проверяем…' : 'Проверить'}
          </GlassButton>
        </>
      )}
    </GlassSheet>
  );
}
