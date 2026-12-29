import { memo, type CSSProperties } from 'react';
import { SEASON_ICONS, seasonOf, type SeasonId } from '@fw/shared';
import { SEASON_ART } from './seasonArt';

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

const art = (id: string) => (seasonOf(id) ? SEASON_ART[id as SeasonId] : null);
const draw = (html: string) => ({ __html: html });

/** Гирлянда под шапкой Telegram; второй слой мигает. */
export function SeasonGarland({ id }: { id: string }) {
  return art(id) ? <div className="season-garland" aria-hidden /> : null;
}

/** Декор колеса: снег на ободе, венок, свечи… Поверх обода, под кнопкой и указателем. */
export const WheelDecor = memo(function WheelDecor({ id }: { id: string }) {
  const a = art(id);
  return a && <svg viewBox="0 0 372 372" className="wheel-decor" aria-hidden dangerouslySetInnerHTML={draw(a.wheel)} />;
});

/** Сугробы, пляж или поляна за таб-баром. */
export const SeasonScene = memo(function SeasonScene({ id }: { id: string }) {
  const a = art(id);
  return a && <svg viewBox="0 0 400 190" preserveAspectRatio="xMidYMax slice" className="season-scene" aria-hidden dangerouslySetInnerHTML={draw(a.scene)} />;
});

/** Колпак, очки или цветы: на аватарке и на указателе колеса. */
export function SeasonHat({ id, className }: { id: string; className: string }) {
  const a = art(id);
  return a && <svg viewBox="0 0 60 50" className={className} aria-hidden dangerouslySetInnerHTML={draw(a.hat)} />;
}
