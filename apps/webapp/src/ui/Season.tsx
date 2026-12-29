import { memo, type CSSProperties } from 'react';
import { SEASON_ICONS, seasonOf } from '@fw/shared';

const COUNT = 16;

/** Частицы праздничной темы: снег, сердца, листья… Только transform, позади карточек, нажатиям не мешают. */
export const SeasonParticles = memo(function SeasonParticles({ id }: { id: string }) {
  const season = seasonOf(id);
  if (!season) return null;
  const { icon, colors, up } = season.particle;
  return (
    <div className={up ? 'season season-up' : 'season'} aria-hidden>
      {Array.from({ length: COUNT }, (_, i) => {
        const time = 11 + ((i * 7) % 9);
        const style = {
          left: `${(i * 61.8) % 100}%`,
          width: 13 + ((i * 5) % 15),
          color: colors[i % colors.length],
          opacity: 0.55 + ((i * 3) % 5) * 0.1,
          animationDuration: `${time}s`,
          animationDelay: `${-((i * 3.7) % time).toFixed(1)}s`,
          '--dx': `${((i * 37) % 90) - 45}px`,
        } as CSSProperties;
        return (
          <svg key={i} viewBox="0 0 256 256" fill="currentColor" style={style}>
            <path d={SEASON_ICONS[icon]} />
          </svg>
        );
      })}
    </div>
  );
});

/** Иконки темы на ободе колеса. */
export function RimIcons({ id }: { id: string }) {
  const season = seasonOf(id);
  if (!season) return null;
  const n = 20;
  return (
    <svg viewBox="0 0 372 372" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      {Array.from({ length: n }, (_, i) => {
        const deg = ((i + 0.5) / n) * 360;
        const a = (deg * Math.PI) / 180;
        return <path key={i} d={SEASON_ICONS[season.icons[i % season.icons.length]]} fill={season.tones[i % 3].b} transform={`translate(${(186 + Math.sin(a) * 175.5).toFixed(1)} ${(186 - Math.cos(a) * 175.5).toFixed(1)}) rotate(${deg.toFixed(0)}) scale(.055) translate(-128 -128)`} />;
      })}
    </svg>
  );
}
