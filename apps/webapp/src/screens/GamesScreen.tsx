import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Play } from '@phosphor-icons/react';
import { ROAD_LEVELS, roadMult, type ArenaState, type RoadLevel, type RoadState } from '@fw/shared';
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
      <button type="button" onClick={() => openGame(null)} className="-mt-2 flex min-h-[44px] items-center gap-1 text-[17px] text-[var(--link)]">
        <ArrowLeft size={20} aria-hidden />
        Игры
      </button>
      {game === 'road' ? <RoadScreen /> : <ArenaScreen />}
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
  const top = Math.max(...(Object.keys(ROAD_LEVELS) as RoadLevel[]).map((id) => roadMult(id, ROAD_LEVELS[id].lanes, road?.fee ?? 5)));
  const open = (game: Game) => {
    haptic.light();
    openGame(game);
    window.scrollTo({ top: 0 });
  };
  return (
    <>
      <ScreenHeader title="Игры" coins={coins} />
      <div className="games">
        <button type="button" className="game-card" onClick={() => open('road')}>
          <RoadArt />
          <span className="info">
            <h2>Дорога</h2>
            <p>{road?.game?.status === 'ACTIVE' ? 'Партия ждёт вас' : `Заберите до ${multText(top)}`}</p>
            <span className="go">
              <Play size={16} weight="fill" aria-hidden />
              {road?.game?.status === 'ACTIVE' ? 'Продолжить' : 'Играть'}
            </span>
          </span>
        </button>
        <button type="button" className="game-card" onClick={() => open('arena')}>
          <ArenaArt />
          <span className="info">
            <h2>Арена</h2>
            <p>{bank ? `В банке ${bank.toLocaleString('ru-RU')} ★` : 'Один забирает весь банк'}</p>
            <span className="go">
              <Play size={16} weight="fill" aria-hidden />
              Играть
            </span>
          </span>
        </button>
      </div>
    </>
  );
}

function RoadArt() {
  return (
    <svg viewBox="0 0 360 176" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      <defs>
        <linearGradient id="road-fade">
          <stop offset=".4" stopColor="#1b2756" />
          <stop offset=".74" stopColor="#1b2756" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="-300" width="660" height="176" fill="#2d3563" />
      <g transform="rotate(14 270 88)">
        {[150, 246, 342].map((x) => (
          <path key={x} d={`M${x} -60V240`} stroke="#6570a8" strokeWidth="5" strokeDasharray="30 24" strokeLinecap="round" />
        ))}
        <g transform="translate(208 24)">
          <RoadCar variant={3} />
        </g>
        <g transform="translate(328 58) scale(1.12)">
          <RoadCar variant={0} />
        </g>
      </g>
      <rect x="-300" width="660" height="176" fill="url(#road-fade)" />
      <ellipse cx="262" cy="166" rx="40" ry="8" fill="#0006" />
      <g transform="translate(262 168) scale(.25) translate(-334 -634)">
        <RoadHero />
      </g>
    </svg>
  );
}

function ArenaArt() {
  return (
    <svg viewBox="0 0 360 176" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      <defs>
        <linearGradient id="arena-fade">
          <stop offset=".4" stopColor="#0f2c5c" />
          <stop offset=".78" stopColor="#0f2c5c" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="arena-ball" cx=".32" cy=".25">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#ffc13b" />
        </radialGradient>
      </defs>
      <rect x="-300" width="660" height="176" fill="#0f2c5c" />
      <g stroke="#091222" strokeWidth="3" strokeLinejoin="round">
        <path d="M120 -10H232L204 84L128 110Z" fill="#2f73cf" />
        <path d="M232 -10H370V52L286 98L204 84Z" fill="#d94a71" />
        <path d="M370 52V190H298L286 98Z" fill="#0fa08c" />
        <path d="M128 110L204 84L286 98L298 190H120Z" fill="#8a5bd6" />
      </g>
      {[
        ['А', 178, 38, '#378fff'],
        ['М', 298, 36, '#fe5785'],
        ['К', 332, 124, '#11cbae'],
        ['Д', 222, 140, '#ac73ff'],
      ].map(([name, x, y, fill]) => (
        <g key={name} transform={`translate(${x} ${y})`}>
          <circle r="17" fill={String(fill)} stroke="#ffffff" strokeWidth="2.5" />
          <text y="6" textAnchor="middle" fill="#fff" fontWeight="700" fontSize="17">
            {name}
          </text>
        </g>
      ))}
      <rect x="-300" width="660" height="176" fill="url(#arena-fade)" />
      <path d="M206 56Q232 64 254 84" fill="none" stroke="#fff3c4" strokeWidth="4" strokeLinecap="round" strokeDasharray="1 9" />
      <circle cx="264" cy="92" r="13" fill="url(#arena-ball)" stroke="#fff" strokeWidth="3" />
    </svg>
  );
}
