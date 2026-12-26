import type { ReactNode } from 'react';
import { Btn, Card } from '../ui';
import { post } from '../api';
import { useAct } from '../lib';

/** Возврат шансов к исходным: колёса, бонусы и «Дорога» одной кнопкой. */
export function ResetChances({ children }: { children?: ReactNode }) {
  const { busy, run } = useAct();
  return (
    <Card title="Сброс шансов">
      <p className="muted">Возвращает исходные шансы: «Дорогу» (проценты и иксы), оба колеса, бонусы за серию и друзей. Ставки, шансы NFT и призов, которые вы добавили сами, не меняются.</p>
      <div className="row">
        <Btn variant="danger" disabled={busy} onClick={() => run(() => post('/admin/chances/reset', {}, { confirm: 'Сбросить все шансы — «Дорогу», оба колеса и бонусы — к исходным? Ваши изменения шансов пропадут.' }), 'Все шансы сброшены', ['/admin/settings', '/admin/wheel', '/admin/prizes'])}>Сбросить все шансы</Btn>
        {children}
      </div>
    </Card>
  );
}
