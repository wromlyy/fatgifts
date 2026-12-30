import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Play } from '@phosphor-icons/react';
import type { ArenaState, MinesState, RoadState } from '@fw/shared';
import { useMe } from '../hooks';
import { get } from '../lib/api';
import { haptic, tg } from '../lib/tg';
import { useApp, type Game } from '../store';
import { ScreenHeader } from '../ui/common';
import { ArenaScreen } from './ArenaScreen';
import { multText } from './RoadBoard';
import { ArenaArt, MinesArt, RoadArt, UpgradeArt } from './GameArt';
import { MinesScreen } from './MinesScreen';
import { RoadScreen } from './RoadScreen';
import { UpgradeScreen } from './UpgradeScreen';
import './road.css';

/** Вкладка «Игры»: лобби с баннерами и сами игры. */
export function GamesScreen() {
  const game = useApp((s) => s.game);
  const openGame = useApp((s) => s.openGame);

  // Кнопка «Назад» Telegram.
  useEffect(() => {
    if (!game) return;
    const back = () => openGame(null);
    tg?.BackButton?.show();
    tg?.BackButton?.onClick(back);
    return () => {
      tg?.BackButton?.offClick(back);
      tg?.BackButton?.hide();
    };
  }, [game, openGame]);

  if (!game) return <Lobby />;
  return (
    <>
      <button type="button" onClick={() => openGame(null)} className="-mt-2 flex min-h-[44px] items-center gap-1 text-[17px] font-semibold text-[var(--link)]">
        <ArrowLeft size={20} aria-hidden />
        Игры
      </button>
      {game === 'road' ? <RoadScreen /> : game === 'upgrade' ? <UpgradeScreen /> : game === 'mines' ? <MinesScreen /> : <ArenaScreen />}
    </>
  );
}

function Lobby() {
  const openGame = useApp((s) => s.openGame);
  const coins = useMe().data?.coins ?? 0;
  // Свои ключи: у экранов игр те же данные живут с другими сроками.
  const arena = useQuery({ queryKey: ['games', 'arena'], queryFn: () => get<ArenaState>('/arena'), refetchInterval: 6000 }).data;
  const road = useQuery({ queryKey: ['games', 'road'], queryFn: () => get<RoadState>('/road'), staleTime: 0 }).data;
  const mines = useQuery({ queryKey: ['games', 'mines'], queryFn: () => get<MinesState>('/mines'), staleTime: 0 }).data;
  const bank = arena?.players.reduce((n, p) => n + p.stake, 0) ?? 0;
  const top = road && Math.max(...Object.values(road.mults).flat());
  const open = (game: Game) => {
    haptic.light();
    openGame(game);
    window.scrollTo({ top: 0 });
  };
  return (
    <>
      <ScreenHeader title="Игры" coins={coins} />
      <div className="games">
        <GameCard title="Дорога" text={top ? `до ${multText(top)}` : 'Добегите до приза'} waiting={road?.game?.status === 'ACTIVE'} onOpen={() => open('road')}>
          <RoadArt />
        </GameCard>
        <GameCard title="Мины" text="Собирайте кепки" waiting={mines?.game?.status === 'ACTIVE'} onOpen={() => open('mines')}>
          <MinesArt />
        </GameCard>
        <GameCard title="Апгрейд" text="Мишку на алмаз" onOpen={() => open('upgrade')}>
          <UpgradeArt />
        </GameCard>
        <GameCard title="Арена" text={bank ? `В банке ${bank.toLocaleString('ru-RU')} ★` : 'Один забирает всё'} onOpen={() => open('arena')}>
          <ArenaArt />
        </GameCard>
      </div>
    </>
  );
}

/** Карточка-постер: рисунок во всю площадь, название поверх. waiting — есть незаконченная партия. */
function GameCard({ title, text, waiting, onOpen, children }: { title: string; text: string; waiting?: boolean; onOpen(): void; children: ReactNode }) {
  return (
    <button type="button" className="game-card framed" onClick={onOpen}>
      <span className="art">{children}</span>
      {waiting && <span className="tag">Партия ждёт</span>}
      <span className="info">
        <span className="min-w-0">
          <h2>{title}</h2>
          <p>{text}</p>
        </span>
        <span className="go" aria-hidden><Play size={18} weight="fill" /></span>
      </span>
    </button>
  );
}
