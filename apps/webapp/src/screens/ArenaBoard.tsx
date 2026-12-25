import { useEffect, useMemo, useRef } from 'react';
import { THROW_MS, type ArenaState } from '@fw/shared';
import { ball, layout, contains } from './arenaGeometry';
import { haptic } from '../lib/tg';

const colors = ['#378fff','#fe5785','#11cbae','#ac73ff','#ff9238','#34c2ff','#ef68d0','#85ca47','#726cff','#ff6155'];
export const color = (index: number) => colors[index % colors.length];

export function ArenaBoard({ round, offset, result }: { round: ArenaState; offset: number; result: boolean }) {
  const { players, winner, closes, id } = round;
  const stakes = players.map(p => p.stake).join(',');
  const cells = useMemo(() => layout(stakes ? stakes.split(',').map(Number) : []), [stakes]);
  const svg = useRef<SVGSVGElement>(null);
  const clock = useRef(offset);
  clock.current = offset;
  useEffect(() => {
    if (winner === null || !svg.current || result) return;
    const trail = svg.current.querySelectorAll('circle[data-ball]');
    const regions = svg.current.querySelectorAll('polygon[data-region]');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0, active = -1;
    function animate() {
      const t = (Date.now()+clock.current-closes)/THROW_MS;
      const pos = (delay: number) => ball(cells[winner!].center,id,reduced ? 1 : t-delay);
      const current = cells.findIndex(c => contains(c.points,pos(0)));
      if (active !== current) {
        regions[active]?.classList.remove('lit');
        regions[current]?.classList.add('lit');
        active = current;
      }
      trail.forEach((node,i) => {
        const [x,y] = pos((12-i)*0.00095);
        node.setAttribute('transform','translate('+x+' '+y+')');
      });
      if (t < 1 && !reduced) frame = requestAnimationFrame(animate);
    }
    animate();
    return () => {
      cancelAnimationFrame(frame);
      regions[active]?.classList.remove('lit');
    };
  }, [cells, winner, closes, id, result]);
  useEffect(() => { if (result) haptic.impact(); }, [result]);

  return <svg ref={svg} viewBox="0 0 360 300" className="arena-board" aria-label="Поле арены">
    <defs>
      <radialGradient id="orb" cx=".32" cy=".25"><stop stopColor="white"/><stop offset="1" stopColor="#ffc13b"/></radialGradient>
      <pattern id="arena-dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="8" cy="8" r=".9" fill="#9bccff" opacity=".24"/></pattern>
      {players.map((p,i) => <radialGradient key={i} id={'tile'+i} r=".76">
        <stop stopColor={color(i)} stopOpacity=".84"/><stop offset="1" stopColor={color(i)} stopOpacity=".24"/>
      </radialGradient>)}
    </defs>
    {!players.length && <g>
      {[0,1,2].map(i => <ellipse key={i} cx="180" cy="124" rx={67+32*i} ry={28+15*i} transform={'rotate(-22 180 124)'} stroke="#63bcff" opacity={.52-i*.14} fill="none"/>)}
      <circle className="arena-orb" cx="180" cy="124" r="23" fill="url(#orb)" stroke="white" strokeWidth="3"/>
      <circle cx="260" cy="73" r="5" fill="#88dfff"/>
      <text x="180" y="232" textAnchor="middle" fill="white" fontWeight="750" fontSize="19">Откройте банк</text>
      <text x="180" y="254" textAnchor="middle" fill="#aac5e0" fontSize="13">Ждём ставку второго игрока</text>
    </g>}
    {cells.map(({ points, center: [x,y], radius }, i) => {
      const p = players[i], won = result && i === winner;
      const size = Math.min(20,radius*.62);
      return <g key={i} opacity={!result || won ? 1 : .22}>
        <polygon data-region="" points={points.join(' ')} fill={'url(#tile'+i+')'} stroke={won ? '#ffdc78' : p.mine ? '#fff' : '#091222'} strokeWidth={won ? 5 : 2} strokeLinejoin="round"/>
        {size > 4 && <g transform={'translate('+x+' '+y+')'} textAnchor="middle" fill="white" fontWeight="700">
          <circle cy={-size*.34} r={size} fill={color(i)} stroke={won ? '#ffdc78' : '#ffffff85'} strokeWidth="2"/>
          <text y="1" fontSize={size}>{p.mine ? 'Я' : Array.from(p.name)[0]}</text>
          {p.photo?.startsWith('https://') && <image href={p.photo} x={-size} y={-size*1.34} width={2*size} height={2*size} style={{ clipPath:'circle(50%)' }} preserveAspectRatio="xMidYMid slice"/>}
          {radius > 20 && <g transform={'translate(0 '+(size+5)+')'}>
            <rect x="-23" y="-9" width="46" height="18" rx="9" fill="#080a18c9"/>
            <text y="4" fontSize={p.stake > 9999 ? 8 : 11}>{p.stake} <tspan fill="#ffce50">★</tspan></text>
          </g>}
          {won && <text y={-size*1.5} fill="#ffda62" fontSize="25">♛</text>}
        </g>}
      </g>;
    })}
    <rect width="360" height="300" fill="url(#arena-dots)" opacity=".42"/>
    {winner !== null && !result && Array.from({length:13},(_,i) =>
      <circle data-ball="" key={i} r={i===12 ? 7 : 1+i*.43} opacity={i===12 ? 1 : i/19} fill={i===12 ? 'url(#orb)' : '#fff9d8'} stroke={i===12 ? 'white' : 'none'} strokeWidth="3" className={i===12 ? 'arena-orb' : ''}/>)}
  </svg>;
}
