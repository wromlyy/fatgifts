import { memo } from 'react';

const INK = '#0c0e18';
const GLASS = '#18233b';
const outline = { stroke: INK, strokeWidth: 2.5, strokeLinejoin: 'round' as const };

/** Кузов, тень кузова, блик, акцент (полоса, салон, суппорты). */
const PAINT = [
  { kind: 'hyper', body: '#e02846', shade: '#a3152f', light: '#ff6d82', accent: '#15161d' },
  { kind: 'suv', body: '#20232e', shade: '#12141c', light: '#525a72', accent: '#e8b64c' },
  { kind: 'cabrio', body: '#f2f4f8', shade: '#c3cad8', light: '#ffffff', accent: '#b5552f' },
  { kind: 'hyper', body: '#f5a400', shade: '#bd7200', light: '#ffd467', accent: '#15161d' },
  { kind: 'limo', body: '#173f8f', shade: '#0e2a64', light: '#4d7be0', accent: '#d5dbe8' },
  { kind: 'coupe', body: '#0f8f6b', shade: '#08614a', light: '#46d3a7', accent: '#e8b64c' },
] as const;
export const ROAD_CARS = PAINT.length;

/** Машина сверху, носом вниз; примерно 66×126 вокруг нуля. */
export const RoadCar = memo(function RoadCar({ variant }: { variant: number }) {
  const { kind, body, shade, light, accent } = PAINT[variant % PAINT.length];
  const suv = kind === 'suv';
  const hyper = kind === 'hyper';
  const limo = kind === 'limo';
  const shape = suv
    ? 'M-24 -58H24Q31 -58 31 -50V50Q31 60 22 60H-22Q-31 60 -31 50V-50Q-31 -58 -24 -58Z'
    : hyper
      ? 'M-21 -60Q0 -65 21 -60Q31 -57 32 -44L31 -16Q26 -2 27 14L30 36Q29 53 17 60Q0 67 -17 60Q-29 53 -30 36L-27 14Q-26 -2 -31 -16L-32 -44Q-31 -57 -21 -60Z'
      : 'M-20 -61Q0 -65 20 -61Q29 -58 30 -46L29 -8L30 38Q29 56 18 61Q0 66 -18 61Q-29 56 -30 38L-29 -8L-30 -46Q-29 -58 -20 -61Z';
  return (
    <g>
      <ellipse cx="4" cy="6" rx="36" ry="64" fill="#0006" />
      {/* Свет фар на асфальте */}
      <path d="M-22 60L-34 104H-4L-12 60ZM22 60L34 104H4L12 60Z" fill="#fff3b8" opacity=".13" />
      {[-46, 22].map((y) => (
        <g key={y} fill={INK}>
          <rect x="-35" y={y} width="9" height="24" rx="3.5" />
          <rect x="26" y={y} width="9" height="24" rx="3.5" />
        </g>
      ))}
      <path d={shape} fill={body} {...outline} />
      {/* Объём: тёмный правый борт, блик слева */}
      <path d="M19 -55Q27 -52 27 -42L25 -10L27 38Q26 50 18 56L20 30L18 0Z" fill={shade} />
      <path d="M-22 -50Q-26 -46 -26 -38L-24 -10L-26 34Q-25 46 -20 52L-22 24L-21 -4Z" fill={light} opacity=".75" />
      {hyper && (
        <>
          <path d="M-7 -60H7L5 64H-5Z" fill={accent} opacity=".9" />
          <path d="M-30 -62H30V-54H-30Z" fill={accent} {...outline} />
          <path d="M-27 -12L-21 -4L-23 10ZM27 -12L21 -4L23 10Z" fill={INK} />
          <path d="M-14 44L-7 40V52ZM14 44L7 40V52Z" fill={INK} />
        </>
      )}
      {limo && <path d="M-17 34H17L15 60Q0 64 -15 60ZM-18 -40H18L16 -60Q0 -63 -16 -60Z" fill={accent} />}
      {/* Капот и багажник */}
      <path d="M-14 36Q-11 48 -10 58M14 36Q11 48 10 58M-15 -44Q0 -41 15 -44" fill="none" stroke={shade} strokeWidth="1.6" strokeLinecap="round" />
      {kind === 'cabrio' ? (
        <>
          <path d="M-20 -34Q0 -39 20 -34L21 16Q0 11 -21 16Z" fill="#33231d" {...outline} />
          {[-10, 10].map((x) => (
            <g key={x} fill={accent}>
              <rect x={x - 8} y="-29" width="16" height="13" rx="4" />
              <rect x={x - 8} y="-12" width="16" height="17" rx="4" />
              <path d={`M${x - 4} -10V3M${x + 4} -10V3`} stroke="#7d3218" strokeWidth="1.4" />
            </g>
          ))}
          <path d="M-22 14Q0 8 22 14L23 26Q0 32 -23 26Z" fill="#9ed2ee" opacity=".85" {...outline} />
        </>
      ) : (
        <>
          <path d={suv ? 'M-23 -50H23V-38H-23Z' : 'M-17 -26Q0 -23 17 -26L21 -41Q0 -46 -21 -41Z'} fill={GLASS} {...outline} />
          <path d={suv ? 'M-24 12H24L26 28H-26Z' : 'M-18 6Q0 1 18 6L23 27Q0 35 -23 27Z'} fill={GLASS} {...outline} />
          <path d={suv ? 'M-23 -34H23V10H-23Z' : 'M-18 -25Q0 -22 18 -25L19 5Q0 0 -19 5Z'} fill={hyper ? accent : body} {...outline} />
          <path d={suv ? 'M-13 -26H13V0H-13Z' : 'M-11 -19Q0 -17 11 -19L12 -2Q0 -5 -12 -2Z'} fill={GLASS} />
          <path d="M-16 11L-6 9L-14 25L-20 25Z" fill="#fff" opacity=".28" />
          {suv && <path d="M-19 -34V10M19 -34V10" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />}
        </>
      )}
      {/* Решётка, фары, стоп-сигналы, зеркала */}
      {(suv || limo) && <path d="M-9 56H9V61H-9Z" fill={accent} stroke={INK} strokeWidth="1.5" />}
      {suv ? (
        <g fill="#fff6cf" stroke={INK} strokeWidth="1.5">
          <circle cx="-21" cy="54" r="4.5" />
          <circle cx="21" cy="54" r="4.5" />
        </g>
      ) : (
        <path d="M-26 45L-13 55L-16 58Q-25 55 -26 45ZM26 45L13 55L16 58Q25 55 26 45Z" fill="#fff6cf" stroke={INK} strokeWidth="1.2" />
      )}
      <path d="M-23 -57H-9M23 -57H9" stroke="#ff3348" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M-29 14L-38 18V23L-29 21ZM29 14L38 18V23L29 21Z" fill={kind === 'hyper' ? accent : body} {...outline} strokeWidth="2" />
    </g>
  );
});
