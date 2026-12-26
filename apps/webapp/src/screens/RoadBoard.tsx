import { useMemo, type CSSProperties } from 'react';
import { ROAD_LEVELS, roadPayout, roadPrizes, type RoadGame, type RoadGift, type RoadLevel } from '@fw/shared';
import { RoadCar } from './RoadCar';
import { RoadHero } from './RoadHero';

const LANE = 92;
const CURB = 114;
const HEIGHT = 356;
const HATCH = 200;
const HERO_SCALE = 0.193;
const INK = '#1b2038';
const outline = { stroke: INK, strokeWidth: 2.5, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const laneX = (lane: number) => CURB + LANE * (lane - 0.5);
/** ×1,45 · ×16,82 · ×159,6: лишние знаки отбрасываются, а не округляются вверх. */
export function multText(mult: number) {
  const digits = mult < 10000 ? 2 : 1;
  return '×' + (Math.floor(mult / 10 ** (2 - digits)) / 10 ** digits).toLocaleString('ru-RU', { minimumFractionDigits: digits });
}
const stars = (n: number) => n.toLocaleString('ru-RU');

/** Плитка тротуара; одинаковая у старта и финиша. */
function Pavement({ x, width }: { x: number; width: number }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <rect width={width} height={HEIGHT} fill="#8b91a6" />
      {Array.from({ length: 8 }, (_, row) => {
        const split = row % 2 ? 0.5 : 0.32;
        return [
          [2, width * split - 3],
          [width * split + 1, width * (1 - split) - 3],
        ].map(([left, w]) => (
          <g key={`${row}-${left}`} transform={`translate(${left} ${row * 46 - 14})`}>
            <rect width={w} height="43" rx="5" fill="#a9afc2" />
            <rect x="3" y="3" width={w - 6} height="4" rx="2" fill="#c0c6d6" />
          </g>
        ));
      })}
    </g>
  );
}

function Bush({ x, y, s = 1, flowers }: { x: number; y: number; s?: number; flowers?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-26 14Q-36 4 -26 -7Q-25 -22 -10 -21Q2 -32 14 -21Q28 -20 27 -5Q36 6 25 14Q12 24 0 18Q-14 24 -26 14Z" fill="#2f9e63" {...outline} />
      <path d="M-19 -5Q-16 -15 -6 -14M3 -20Q11 -19 14 -12M-12 7Q-5 11 2 7" fill="none" stroke="#6fd596" strokeWidth="3.5" strokeLinecap="round" />
      {flowers &&
        [
          [-14, 0],
          [8, -8],
          [15, 7],
          [-1, 6],
        ].map(([cx, cy]) => (
          <g key={cx}>
            <circle cx={cx} cy={cy} r="4.6" fill={flowers} />
            <circle cx={cx} cy={cy} r="1.7" fill="#fff3b0" />
          </g>
        ))}
    </g>
  );
}

function Lemonade() {
  return (
    <g transform="translate(20 36) scale(.8)">
      <ellipse cx="48" cy="100" rx="46" ry="8" fill="#0003" />
      <rect x="46" y="18" width="5" height="42" fill="#5b617c" {...outline} />
      <path d="M2 24Q48 -30 96 24Z" fill="#ffc93c" {...outline} />
      <path d="M26 24Q34 -6 48 -4Q63 -6 71 24Z" fill="#fff" {...outline} />
      <circle cx="22" cy="95" r="9" fill={INK} />
      <circle cx="74" cy="95" r="9" fill={INK} />
      <circle cx="22" cy="95" r="3" fill="#a9afc2" />
      <circle cx="74" cy="95" r="3" fill="#a9afc2" />
      <rect x="6" y="56" width="84" height="38" rx="7" fill="#19a974" {...outline} />
      <rect x="6" y="52" width="84" height="10" rx="4" fill="#e9edf6" {...outline} />
      <circle cx="48" cy="78" r="12" fill="#ffe066" {...outline} />
      <path d="M48 69V87M39 78H57M42 72L54 84M54 72L42 84" stroke="#f0a800" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M63 34H78L75 53H66Z" fill="#ffe680" {...outline} />
      <path d="M71 34L76 24" stroke="#ff5b6e" strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

function Barrier() {
  return (
    <g className="road-barrier">
      <ellipse cy="27" rx="42" ry="6" fill="#0005" />
      {[-30, 30].map((x) => (
        <g key={x}>
          <rect x={x - 4} width="8" height="26" rx="3" fill="#5b617c" {...outline} />
          <rect x={x - 11} y="22" width="22" height="7" rx="3" fill="#333a5c" {...outline} />
        </g>
      ))}
      <rect x="-41" y="-10" width="82" height="23" rx="6" fill="#f4f6fb" {...outline} />
      {[-31, -7, 17].map((x) => (
        <path key={x} d={`M${x} -8.7h13l-9 20.4h-13Z`} fill="#e8505f" />
      ))}
      {[-30, 30].map((x) => (
        <circle key={x} cx={x} cy="-16" r="6.5" fill="#ffc93c" {...outline} />
      ))}
    </g>
  );
}

function Star() {
  return (
    <>
      <path d="M0 -17L5.2 -6.2L17 -4.6L8.4 3.6L10.6 15.4L0 9.6L-10.6 15.4L-8.4 3.6L-17 -4.6L-5.2 -6.2Z" fill="#ffc23c" stroke="#ffc23c" strokeWidth="4" strokeLinejoin="round" />
      <path d="M-11 -4L-4.5 -5L-1 -12" fill="none" stroke="#fff3c4" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

function Token({ payout, big, gift }: { payout: number; big: boolean; gift: RoadGift | null }) {
  const text = stars(payout);
  return (
    <g>
      <circle cy="4" r="31" fill="#0004" />
      <circle r="31" fill="url(#road-token)" stroke={big ? '#ffc93c' : '#7c89b5'} strokeWidth="3" />
      {gift ? (
        <image href={gift.imageUrl} x="-25" y="-25" width="50" height="50" onError={(e) => e.currentTarget.setAttribute('href', './prizes/gift.svg')}>
          <title>{gift.name}</title>
        </image>
      ) : (
        <Star />
      )}
      <rect x="-38" y="37" width="76" height="24" rx="12" fill="#161a2e" stroke="#3a4166" strokeWidth="1.5" />
      <text y="53.5" textAnchor="middle" fill="#fff" fontWeight="700" fontSize={text.length > 6 ? 12 : 14}>
        {text} <tspan fill="#ffc93c">★</tspan>
      </text>
    </g>
  );
}

interface Props {
  level: RoadLevel;
  mults: number[];
  amount: number;
  /** Подарки, доступные сейчас; у начатой партии набор свой. */
  gifts: RoadGift[];
  /** Широкое поле для ПК: видно больше полос. */
  wide: boolean;
  /** null — стартовая расстановка до ставки. */
  game: RoadGame | null;
  onStep?(): void;
}

export function RoadBoard({ level, mults, amount, gifts, wide, game, onStep }: Props) {
  const WIDTH = wide ? CURB + LANE * 5 : 390;
  const { lanes } = ROAD_LEVELS[level];
  const steps = game?.steps ?? 0;
  const lost = game?.status === 'LOST';
  // Машина вылетает то сразу, то после паузы: у каждой партии своя.
  const wait = lost ? (parseInt(game.id.replace(/\W/g, '').slice(-2), 36) % 9) * 0.06 : 0;
  const hero = lost ? steps + 1 : steps;
  const finish = CURB + LANE * lanes;
  const camera = hero ? Math.min(finish + CURB - WIDTH, Math.max(0, laneX(hero) - WIDTH * 0.34)) : 0;
  const cells = useMemo(() => mults.map((mult, i) => ({ lane: i + 1, mult })), [mults]);
  const prizes = useMemo(() => game?.prizes ?? roadPrizes(amount, mults, gifts), [game?.prizes, amount, mults, gifts]);
  const next = !game || game.status === 'ACTIVE' ? steps + 1 : 0;

  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} style={{ ['--wait' as string]: `${wait}s` }} className="road-board" role="img" aria-label={`Дорога: пройдено полос ${steps} из ${lanes}`}>
      <defs>
        <radialGradient id="road-token" cx=".4" cy=".3">
          <stop stopColor="#454f80" />
          <stop offset="1" stopColor="#1e2340" />
        </radialGradient>
      </defs>
      <g className="road-camera" style={{ transform: `translateX(${-camera}px)` }}>
        <rect width={finish + CURB} height={HEIGHT} fill="#272c4a" />
        {cells.slice(1).map(({ lane }) => (
          <path key={lane} d={`M${CURB + LANE * (lane - 1)} -8V${HEIGHT}`} stroke="#565e8c" strokeWidth="4" strokeDasharray="28 22" strokeLinecap="round" />
        ))}

        <Pavement x={0} width={CURB - 7} />
        <rect x={CURB - 7} width="7" height={HEIGHT} fill="#d9deea" />
        <rect x={CURB} width="5" height={HEIGHT} fill="#171b30" />
        <rect width="15" height={HEIGHT} fill="#2a7f55" />
        <Bush x={4} y={34} s={0.85} />
        <Bush x={3} y={168} s={0.7} flowers="#ff7b9c" />
        <Lemonade />
        <Bush x={12} y={286} flowers="#ffd84d" />
        <Bush x={62} y={318} s={0.75} />

        <Pavement x={finish + 7} width={CURB - 7} />
        <rect x={finish} width="7" height={HEIGHT} fill="#d9deea" />
        {Array.from({ length: 26 }, (_, i) => (
          <rect key={i} x={finish + 14 + (i % 2) * 12} y={i * 14} width="12" height="14" fill={INK} opacity=".85" />
        ))}
        <path d={`M${finish + 60} 262V90`} stroke="#5b617c" strokeWidth="6" strokeLinecap="round" />
        <path d={`M${finish + 63} 92Q${finish + 82} 80 ${finish + 104} 94V132Q${finish + 82} 118 ${finish + 63} 130Z`} fill="#19a974" {...outline} />
        <Bush x={finish + 74} y={300} flowers="#ff7b9c" />

        {cells.map(({ lane, mult }) => {
          const done = lane <= steps;
          const active = lane === next;
          const hit = lost && lane === hero;
          const label = multText(mult);
          return (
            <g key={lane} transform={`translate(${laneX(lane)} 0)`} className={active && onStep ? 'road-next' : undefined} onClick={active ? onStep : undefined}>
              {active && <rect x={-LANE / 2} width={LANE} height={HEIGHT} fill="#fff" opacity=".035" />}
              <g transform={`translate(0 ${HATCH})`}>
                {active && <ellipse className="road-pulse" rx="40" ry="38" fill="none" stroke="#4ea4ff" strokeWidth="3" />}
                <ellipse cy="6" rx="37" ry="35" fill="#171b30" />
                <ellipse className={hit ? 'road-late-ring' : undefined} rx="37" ry="35" fill="#3b4268" stroke={hit ? '#ff6961' : done ? '#34c759' : active ? '#4ea4ff' : '#4a5179'} strokeWidth="4" />
                <ellipse rx="21" ry="20" fill="none" stroke="#525a88" strokeWidth="8" strokeDasharray="9 6" />
                <ellipse rx="9" ry="8" fill="#525a88" />
              </g>
              <g transform="translate(0 82)">
                {done ? (
                  <g transform="translate(0 16)">
                    <Barrier />
                  </g>
                ) : (
                  <g transform="translate(0 -26)">
                    <Token payout={roadPayout(amount, mult)} big={mult >= 1000} gift={prizes[lane - 1]} />
                  </g>
                )}
              </g>
              <rect className={hit ? 'road-late' : undefined} x="-37" y="252" width="74" height="31" rx="10" fill={hit ? '#c33b3b' : done ? '#1f8f45' : active ? '#1f74db' : '#3a4168'} />
              <text y="273" textAnchor="middle" fill="#fff" fontWeight="700" fontSize={label.length > 6 ? 13 : 15}>
                {label}
              </text>
            </g>
          );
        })}

        {/* Редкие машины на ещё не пройденных полосах */}
        {cells.map(({ lane }) => {
          if (lane <= hero) return null;
          const fast = (lane + level.length) % 3 === 0;
          const duration = 9 + ((lane * 37) % 50) / 10;
          const style: CSSProperties = { animationDuration: `${duration}s`, animationDelay: `${-((lane * 29) % 80) / 10 - 1.6}s` };
          return (
            <g key={`${level}-${lane}`} transform={`translate(${laneX(lane)} 0)`} pointerEvents="none">
              <g className={fast ? 'road-car fast' : 'road-car'} style={style}>
                <RoadCar variant={lane * 5 + level.length} />
              </g>
            </g>
          );
        })}
        {/* Машина упирается в свежую перегородку */}
        {steps > 0 && !lost && game?.status === 'ACTIVE' && steps % 2 === 0 && (
          <g key={`stop-${steps}`} transform={`translate(${laneX(steps)} 0)`} pointerEvents="none">
            <g className="road-stop">
              <RoadCar variant={steps + 1} />
            </g>
          </g>
        )}

        <g className="road-hero" style={{ transform: `translate(${hero ? laneX(hero) : 62}px, ${HATCH + 38}px)` }} pointerEvents="none">
          <ellipse className={lost ? 'road-gone' : undefined} rx="26" ry="6" fill="#0006" />
          <g key={`${game?.id}-${hero}`} className={lost ? 'road-hit' : hero ? 'road-hop' : undefined}>
            <g transform={`scale(${HERO_SCALE}) translate(-334 -634)`}>
              <RoadHero />
            </g>
          </g>
        </g>
        {lost && (
          <g key={game.id} transform={`translate(${laneX(hero)} 0)`} pointerEvents="none">
            <g className="road-crash">
              <RoadCar variant={hero * 5 + level.length} />
            </g>
          </g>
        )}
      </g>
    </svg>
  );
}
