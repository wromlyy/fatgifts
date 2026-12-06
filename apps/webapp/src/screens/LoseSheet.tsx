import type { MeDto } from '@fw/shared';
import { GlassButton, GlassSheet } from '../ui/glass';
import { TgEmoji } from '../ui/rich';
import { useTasks } from '../hooks';
import { openTgLink } from '../lib/tg';
import { plural } from '../lib/format';

const fill = (t: string, vars: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

/**
 * Плашка проигрыша: большой эмодзи, «Упс.. Не повезло», приглашение друга (+N прокрутов за каждого),
 * серия дней до награды из задания «Серия» и кнопка «Пригласить друга». Тексты меняются в админке.
 */
export function LoseSheet({ open, onClose, onAgain, me }: { open: boolean; onClose(): void; onAgain(): void; me: MeDto }) {
  const tasks = useTasks();
  const t = me.ui.texts;
  const spins = me.inviteReward;
  const streakTask = tasks.data?.find((x) => x.kind === 'STREAK' && !x.done);
  const left = streakTask ? Math.max(0, streakTask.target - me.streakDays) : 0;
  const reward = streakTask
    ? [streakTask.rewardCoins ? `${streakTask.rewardCoins} ${plural(streakTask.rewardCoins, 'звезда', 'звезды', 'звёзд')}` : '', streakTask.rewardSpins ? `${streakTask.rewardSpins} ${plural(streakTask.rewardSpins, 'прокрут', 'прокрута', 'прокрутов')}` : ''].filter(Boolean).join(' и ')
    : '';
  const canAgain = me.spinsBalance > 0 || me.freeSpinAvailable;

  const invite = () => {
    const text = 'Крути колесо и забирай подарки Telegram';
    openTgLink(`https://t.me/share/url?url=${encodeURIComponent(me.refLink)}&text=${encodeURIComponent(text)}`);
  };

  return (
    <GlassSheet open={open} onClose={onClose} title={t['lose.title'] ?? 'Упс..'}>
      <div className="flex flex-col items-center pb-1 text-center" role="status" aria-live="assertive">
        <div className="float grid h-[132px] w-[132px] place-items-center" aria-hidden>
          {me.ui.loseEmojiId ? <TgEmoji id={me.ui.loseEmojiId} alt="🎁" size={120} /> : <span style={{ fontSize: 104, lineHeight: 1 }}>🎁</span>}
        </div>
        <p className="mt-1 text-[26px] font-extrabold uppercase italic tracking-tight">{t['lose.title'] ?? 'Упс..'}</p>
        <p className="text-[17px] font-semibold">{t['lose.subtitle'] ?? 'Не повезло'}</p>
        {spins > 0 && (
          <p className="mt-2 max-w-[34ch] text-[15px] text-muted">
            {fill(t['lose.invite'] ?? 'Пригласи друга — и получи +{spins} {spinsWord} за каждого!', { spins, spinsWord: plural(spins, 'прокрут', 'прокрута', 'прокрутов') })}
          </p>
        )}
        {streakTask && left > 0 && (
          <div className="mt-3 max-w-[36ch] text-[15px]">
            <b>
              Серия {me.streakDays} {plural(me.streakDays, 'день', 'дня', 'дней')}. Ещё {left} {plural(left, 'день', 'дня', 'дней')} — и {reward}.
            </b>
            <p className="text-[14px] text-muted">Пропустишь день — серия сгорит.</p>
          </div>
        )}
        <div className="mt-5 grid w-full gap-2">
          {spins > 0 && (
            <GlassButton variant="gold" size="lg" className="w-full rounded-full" onClick={invite}>
              {t['lose.button'] ?? 'Пригласить друга'}
            </GlassButton>
          )}
          {canAgain ? (
            <GlassButton className="w-full rounded-full" onClick={onAgain}>Крутить ещё</GlassButton>
          ) : (
            <GlassButton variant="ghost" className="w-full" onClick={onClose}>Закрыть</GlassButton>
          )}
        </div>
      </div>
    </GlassSheet>
  );
}
