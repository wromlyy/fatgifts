import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { App } from './App';
import { queryClient } from './hooks';
import { applyTheme } from '@fw/shared';
import { fetchTheme } from './lib/api';
import { blockHoldMenu, initTelegram } from './lib/tg';
import { initPerformanceMode } from './lib/perf';
import './styles.css';

initTelegram();
blockHoldMenu();
initPerformanceMode();
// Глобальные цвета задаются в админке; применяются до первого кадра, если успели загрузиться.
void fetchTheme().then((t) => applyTheme(t as never));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* reducedMotion="user": Framer Motion убирает перемещения при prefers-reduced-motion */}
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
