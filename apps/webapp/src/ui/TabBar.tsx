import { GameController, Gift, ListChecks, Package, Trophy, UsersThree, type Icon } from '@phosphor-icons/react';
import { useApp, type Tab } from '../store';
import { haptic } from '../lib/tg';

const TABS: { id: Tab; label: string; icon: Icon }[] = [
  { id: 'wheel', label: 'Колесо', icon: Gift },
  { id: 'games', label: 'Игры', icon: GameController },
  { id: 'giveaways', label: 'Розыгрыши', icon: Trophy },
  { id: 'tasks', label: 'Задания', icon: ListChecks },
  { id: 'friends', label: 'Друзья', icon: UsersThree },
  { id: 'inventory', label: 'Инвентарь', icon: Package },
];

/** Плавающий таб-бар, как в новом Telegram для iOS. Профиль — по аватару в шапке. */
export function GlassTabBar({ badges }: { badges?: Partial<Record<Tab, number>> }) {
  const { tab, setTab } = useApp();
  return (
    <nav aria-label="Разделы" className="tabbar" style={{ bottom: 'calc(var(--safe-bottom) + 12px)' }}>
      <div className="tabs glass-blur">
        {TABS.map(({ id, label, icon: IconC }) => {
          const active = tab === id;
          const n = badges?.[id] ?? 0;
          return (
            <button
              key={id}
              type="button"
              className="tab"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                if (!active) haptic.tick();
                setTab(id);
                window.scrollTo({ top: 0 });
              }}
            >
              {n > 0 && <span className="badge">{n > 9 ? '9+' : n}</span>}
              <IconC size={24} weight={active ? 'fill' : 'regular'} aria-hidden />
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
