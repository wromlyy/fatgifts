/** Иконки админки: один тонкий набор (как в интерфейсе Telegram), без внешних зависимостей. */
const P: Record<string, string> = {
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 21h8',
  wheel: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v6.5M12 14.5V21M3 12h6.5M14.5 12H21M5.6 5.6l4.6 4.6M13.8 13.8l4.6 4.6M18.4 5.6l-4.6 4.6M10.2 13.8l-4.6 4.6',
  gift: 'M3.5 8h17v4h-17zM5 12v8h14v-8M12 8v12M12 8c-1.5-3-5-4-5.5-2S9 8 12 8zM12 8c1.5-3 5-4 5.5-2S15 8 12 8z',
  gem: 'M12 3l9 6-9 12L3 9zM3 9h18M9 3l3 18 3-18',
  tasks: 'M5 4h14v17H5zM9 4V3h6v1M9 12l2 2 4-4M9 17h6',
  flame: 'M12 2.5c.6 3.2-1.3 4.9-2.8 6.6C7.7 10.8 6 12.7 6 15.4 6 18.9 8.7 21.5 12 21.5s6-2.6 6-6.1c0-2.8-1.5-4.6-2.7-6.1-.3 1.4-1 2.5-2.2 3 .6-3.6-.1-7.1-1.1-8.8z',
  users: 'M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2.5 20c.6-3.8 3.2-6 6.5-6s5.9 2.2 6.5 6M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.3c2 .8 3.2 2.8 3.5 5.7',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5',
  chat: 'M4 5h16v11H9l-5 4z',
  wallet: 'M3 6h18v14H3zM3 10h18M16 15h2M6 6l9-3 1 3',
  send: 'M21 3L10 14M21 3l-7 18-4-7-7-4z',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4',
  megaphone: 'M4 10v4a1 1 0 0 0 1 1h2l8 4V5L7 9H5a1 1 0 0 0-1 1zM18 9.5a3.5 3.5 0 0 1 0 5M8 15l1.5 5',
  palette: 'M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.9 1.4-2-.5-1.3.3-2.5 1.7-2.5H17a4 4 0 0 0 4-4C21 7 17 3 12 3zM7.5 11h.01M10 7h.01M15 7.5h.01',
  plane: 'M20.67 3.4 2.94 10.24c-1.21.49-1.2 1.16-.22 1.46l4.55 1.42 10.53-6.64c.5-.3.95-.14.58.19l-8.53 7.7-.31 4.69c.46 0 .66-.21.92-.46l2.21-2.15 4.6 3.4c.85.47 1.46.23 1.67-.79l3.02-14.22c.31-1.24-.47-1.8-1.28-1.44z',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  server: 'M4 4h16v6H4zM4 14h16v6H4zM7 7h.01M7 17h.01',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  chev: 'M9 5l7 7-7 7',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  image: 'M3 4h18v16H3zM9 10a2 2 0 1 1 0-.01M21 16l-5-5-9 9',
  eye: 'M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.5M12 7.6v.2',
  star: 'M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z',
  calendar: 'M3.5 5h17v15.5h-17zM8 3v4M16 3v4M3.5 10h17',
  shopping: 'M6 7h12l-1 13H7zM9 7a3 3 0 0 1 6 0',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 8h.01',
};

export type IconName = keyof typeof P | string;

export function Icon({ name, size = 18, fill, className }: { name: IconName; size?: number; fill?: boolean; className?: string }) {
  const d = P[name] ?? P.info;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden focusable="false" style={{ flex: 'none' }}
      fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
