import { GamesScreen } from './screens/GamesScreen';
import { useEffect, useLayoutEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { WarningCircle } from '@phosphor-icons/react';
import { GlassTabBar } from './ui/TabBar';
import { GlassButton, GlassCard, Skeleton } from './ui/glass';
import { WheelScreen } from './screens/WheelScreen';
import { GiveawaysScreen } from './screens/GiveawaysScreen';
import { TasksScreen } from './screens/TasksSheet';
import { FriendsScreen } from './screens/FriendsScreen';
import { InventoryScreen } from './screens/InventoryScreen';
import { TopupSheet } from './screens/TopupSheet';
import { ProfileScreen } from './screens/ProfileScreen';
import { CaptchaModal, ChannelGateSheet } from './screens/Guards';
import { login, ApiError } from './lib/api';
import { askWriteAccess } from './lib/tg';
import { applyTone } from './lib/season';
import { SeasonGarland, SeasonParticles } from './ui/Season';
import { queryClient, setMe, useGiveaways, useMe, useTasks } from './hooks';
import { errorText, useApp } from './store';

const SCREENS = { games: GamesScreen, wheel: WheelScreen, giveaways: GiveawaysScreen, tasks: TasksScreen, friends: FriendsScreen, inventory: InventoryScreen, profile: ProfileScreen } as const;

type Boot = { state: 'loading' } | { state: 'ready' } | { state: 'error'; message: string; banned?: boolean };

export function App() {
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  const tab = useApp((s) => s.tab);
  const giveawayId = useApp((s) => s.giveawayId);
  const game = useApp((s) => s.game);
  const requestCaptcha = useApp((s) => s.requestCaptcha);
  const reduce = useReducedMotion();
  const ready = boot.state === 'ready';
  const me = useMe(ready);

  // Цвет вкладки: переменные в styles.css выбираются по data-tone.
  useLayoutEffect(() => applyTone({ tab }), [tab]);

  // Праздничная тема из админки: приходит вместе с балансом, меняется без перезапуска.
  const season = useApp((s) => s.season);
  const setSeason = useApp((s) => s.setSeason);
  const nextSeason = me.data?.ui?.season;
  useEffect(() => {
    if (nextSeason !== undefined) setSeason(nextSeason);
  }, [nextSeason, setSeason]);

  const start = async () => {
    setBoot({ state: 'loading' });
    try {
      const r = await login();
      setMe(r.me);
      setBoot({ state: 'ready' });
    } catch (err) {
      setBoot({ state: 'error', message: errorText(err), banned: err instanceof ApiError && err.code === 'BANNED' });
    }
  };

  useEffect(() => {
    void start();
  }, []);

  // При входе просим разрешение присылать сообщения от бота.
  useEffect(() => {
    if (ready) askWriteAccess();
  }, [ready]);

  // Вернулись в приложение (после оплаты, чата, канала) — сразу обновить баланс и инвентарь.
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === 'visible') for (const k of ['me', 'inventory', 'tasks']) void queryClient.invalidateQueries({ queryKey: [k] });
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  // Повторная капча (риск, смена устройства) — сразу после входа.
  useEffect(() => {
    if (ready && me.data?.captchaRequired) {
      void requestCaptcha(me.data.totalSpins === 0 ? 'ONBOARDING' : 'SUSPICIOUS').then((ok) => {
        if (ok) void queryClient.invalidateQueries();
      });
    }
  }, [ready, me.data?.captchaRequired, requestCaptcha]);

  // Название приложения из админки — в заголовок окна.
  useEffect(() => {
    if (me.data?.ui?.appName) document.title = me.data.ui.appName;
  }, [me.data?.ui?.appName]);

  const Screen = SCREENS[tab];
  const maintenance = me.data?.maintenance.enabled;
  const showTabs = ready && !maintenance && !giveawayId;

  return (
    <>
      <div className="wall" aria-hidden />
      <SeasonParticles id={season} />
      <SeasonGarland id={season} />
      <Toasts />
      <main className={`relative z-10 mx-auto w-full max-w-[540px] px-4${tab === 'games' ? ' main-wide' : ''}`} style={{ paddingTop: 'calc(var(--safe-top) + 12px + var(--season-top))', paddingBottom: showTabs ? 'calc(var(--safe-bottom) + 108px + var(--season-bottom))' : 'calc(var(--safe-bottom) + 24px)' }}>
        {boot.state === 'error' ? (
          <GlassCard className="mt-16 px-5 py-6 text-center">
            <WarningCircle size={40} weight="fill" className="mx-auto text-[var(--link)]" aria-hidden />
            <h1 className="fatter mt-3 text-[22px]">{boot.banned ? 'Доступ ограничен' : 'Не удалось войти'}</h1>
            <p className="mt-2 text-muted">{boot.message}</p>
            {!boot.banned && (
              <GlassButton variant="gold" className="mt-5 w-full" onClick={start}>
                Повторить
              </GlassButton>
            )}
          </GlassCard>
        ) : maintenance ? (
          <GlassCard className="mt-16 px-5 py-6 text-center">
            <h1 className="fatter text-[22px]">Технические работы</h1>
            <p className="mt-2 text-muted">{me.data?.maintenance.message}</p>
          </GlassCard>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={boot.state === 'loading' ? 'loading' : `${tab}:${giveawayId ?? game ?? ''}`}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {boot.state === 'loading' ? <BootSkeleton /> : <Screen />}
            </motion.div>
          </AnimatePresence>
        )}
      </main>
      <footer className="sr-only">Колесо подарков</footer>
      {showTabs && <Tabs />}
      <TopupSheet />
      <CaptchaModal />
      <ChannelGateSheet />
    </>
  );
}

/** Бейджи на вкладках: активные розыгрыши и задания, которые можно забрать. */
function Tabs() {
  const giveaways = useGiveaways();
  const tasks = useTasks();
  return (
    <GlassTabBar
      badges={{
        giveaways: (giveaways.data ?? []).filter((g) => g.status === 'ACTIVE' && !g.joined).length,
        tasks: (tasks.data ?? []).filter((t) => t.claimable).length,
      }}
    />
  );
}

function BootSkeleton() {
  return (
    <div aria-busy="true" aria-label="Загрузка">
      <Skeleton className="h-[52px] w-full rounded-full" />
      <Skeleton className="mt-4 h-[82px] w-full" />
      <Skeleton className="mx-auto mt-6 aspect-square w-full max-w-[340px] rounded-full" />
      <Skeleton className="mt-6 h-14 w-full" />
    </div>
  );
}

function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4" style={{ top: 'calc(var(--safe-top) + 12px)' }}>
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: -12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            className={`toast toast-${t.tone} max-w-[440px] rounded-[22px] px-5 pb-3 pt-2.5 text-[15px] font-semibold`}
          >
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
