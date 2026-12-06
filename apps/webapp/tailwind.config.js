/** Tailwind читает токены из CSS-переменных (packages/shared/styles/tokens.css). */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--c-bg)',
        raised: 'var(--c-bg-raised)',
        ink: 'var(--c-text)',
        muted: 'var(--c-text-muted)',
        gold: 'var(--c-gold)',
        'gold-deep': 'var(--c-gold-deep)',
        'on-gold': 'var(--c-on-gold)',
        ice: 'var(--c-ice)',
        amber: 'var(--c-amber)',
        danger: 'var(--c-danger)',
        success: 'var(--c-success)',
        line: 'var(--glass-border)',
        link: 'var(--c-gold)',
        section: '#1C1C1E',
      },
      fontFamily: {
        display: 'var(--font-display)',
        text: 'var(--font-text)',
      },
      borderRadius: {
        card: 'var(--r-card)',
        sheet: 'var(--r-sheet)',
      },
      spacing: {
        safe: 'var(--safe-bottom)',
      },
      transitionTimingFunction: {
        out: 'var(--ease-out)',
      },
    },
  },
  plugins: [],
};
