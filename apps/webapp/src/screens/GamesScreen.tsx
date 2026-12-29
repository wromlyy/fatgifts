import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Play } from '@phosphor-icons/react';
import type { ArenaState, RoadState } from '@fw/shared';
import { useMe } from '../hooks';
import { get } from '../lib/api';
import { haptic, tg } from '../lib/tg';
import { useApp, type Game } from '../store';
import { ScreenHeader } from '../ui/common';
import { ArenaScreen } from './ArenaScreen';
import { multText } from './RoadBoard';
import { RoadCar } from './RoadCar';
import { RoadHero } from './RoadHero';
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
      {game === 'road' ? <RoadScreen /> : game === 'upgrade' ? <UpgradeScreen /> : <ArenaScreen />}
    </>
  );
}

function Lobby() {
  const openGame = useApp((s) => s.openGame);
  const coins = useMe().data?.coins ?? 0;
  // Свои ключи: у экранов игр те же данные живут с другими сроками.
  const arena = useQuery({ queryKey: ['games', 'arena'], queryFn: () => get<ArenaState>('/arena'), refetchInterval: 6000 }).data;
  const road = useQuery({ queryKey: ['games', 'road'], queryFn: () => get<RoadState>('/road'), staleTime: 0 }).data;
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
        <GameCard title="Дорога" text={road?.game?.status === 'ACTIVE' ? 'Партия ждёт вас' : top ? `Заберите до ${multText(top)}` : 'Добегите до приза'} action={road?.game?.status === 'ACTIVE' ? 'Продолжить' : 'Играть'} onOpen={() => open('road')}>
          <RoadArt />
        </GameCard>
        <GameCard title="Апгрейд" text="Мишку на алмаз" action="Играть" onOpen={() => open('upgrade')}>
          <UpgradeArt />
        </GameCard>
        <GameCard title="Арена" text={bank ? `В банке ${bank.toLocaleString('ru-RU')} ★` : 'Один забирает весь банк'} action="Играть" onOpen={() => open('arena')}>
          <ArenaArt />
        </GameCard>
      </div>
    </>
  );
}

function GameCard({ title, text, action, onOpen, children }: { title: string; text: string; action: string; onOpen(): void; children: ReactNode }) {
  return (
    <button type="button" className="game-card framed paper" onClick={onOpen}>
      <span className="art">{children}</span>
      <span className="info">
        <span className="min-w-0">
          <h2>{title}</h2>
          <p>{text}</p>
        </span>
        <span className="btn btn-primary btn-sm shrink-0">
          <Play size={17} weight="fill" aria-hidden />
          {action}
        </span>
      </span>
    </button>
  );
}

function RoadArt() {
  return (
    <svg viewBox="0 0 358 210" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <rect x="-300" y="-200" width="960" height="600" fill="#39427c" />
      <g transform="rotate(12 200 118)">
        {[-172, -66, 40, 146, 252, 358, 464].map((x) => (
          <path key={x} d={`M${x} -180V430`} stroke="#7d89c9" strokeWidth="6" strokeDasharray="32 24" strokeLinecap="round" />
        ))}
        <g transform="translate(92 6) scale(1.15)">
          <RoadCar variant={3} />
        </g>
        <g transform="translate(306 60) scale(1.25)">
          <RoadCar variant={0} />
        </g>
      </g>
      <ellipse cx="196" cy="200" rx="54" ry="9" fill="#0006" />
      <g transform="translate(196 201) scale(.315) translate(-334 -634)">
        <RoadHero />
      </g>
    </svg>
  );
}

function UpgradeArt() {
  return (
    <svg viewBox="0 0 358 200" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <path d="M-300 -200H179V400H-300Z" fill="#c07a35" />
      <path d="M179 -200H700V400H179Z" fill="#2f86e8" />
      <image href="./prizes/bear.webp" x="22" y="57" width="86" height="86" />
      <image href="./prizes/gem.webp" x="250" y="57" width="86" height="86" />
      <circle cx="179" cy="100" r="70" fill="#fff" />
      <circle cx="179" cy="100" r="51" fill="#1440bd" stroke="#0c2b9e" strokeWidth="18" />
      <path d="M131.500 118.700A51 51 0 0 0 226.500 118.700" fill="none" stroke="#ffd021" strokeWidth="18" />
      <text x="179" y="110" textAnchor="middle" fill="#fff" fontWeight="900" fontSize="29" letterSpacing="-1" style={{ fontFamily: 'var(--fat)' }}>×5</text>
    </svg>
  );
}

function ArenaArt() {
  return (
    <svg viewBox="0 0 358 200" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <g stroke="#fff" strokeWidth="6" strokeLinejoin="round">
        <path d="M-200 -80H187L118 280H-200Z" fill="#2f8bff" />
        <path d="M187 -80H560V68L153 105Z" fill="#ff4f86" />
        <path d="M153 105L286 93L260 280H118Z" fill="#12b98f" />
        <path d="M286 93L560 68V280H260Z" fill="#9a5cff" />
      </g>
      {(
        [
          ['А', 78, 92, '#1c66cc'],
          ['М', 262, 42, '#cf2c62'],
          ['К', 204, 150, '#0a8a69'],
          ['Д', 316, 140, '#7437d6'],
        ] as const
      ).map(([name, x, y, fill]) => (
        <g key={name} transform={`translate(${x} ${y})`}>
          <circle r="26" fill={fill} stroke="#fff" strokeWidth="4" />
          <text y="8" textAnchor="middle" fill="#fff" fontWeight="800" fontSize="22" style={{ fontFamily: 'var(--fat)' }}>
            {name}
          </text>
        </g>
      ))}
      <circle cx="152" cy="62" r="15" fill="#ffd021" stroke="#fff" strokeWidth="4" />
    </svg>
  );
}
