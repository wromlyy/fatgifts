/** Tailwind читает токены из CSS-переменных (src/styles.css, общие — packages/shared/styles/tokens.css). */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: 'var(--ink)',
        muted: 'var(--soft)',
        danger: 'var(--bad)',
        success: 'var(--good)',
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
