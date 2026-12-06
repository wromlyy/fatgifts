import { Bars, Card, Stat, Table } from '../ui';
import { useGet } from '../lib';

interface Dash {
  dau: number; wau: number; mau: number; newToday: number; newWeek: number; spinsToday: number; spinsTotal: number; winRateToday: number;
  revenue: { day: number; week: number; month: number; marginMonth: number };
  arpu: number; arppu: number;
  funnel: { step: string; count: number }[];
  withdrawals: Record<string, number>;
  topReferrers: { maskedName: string; count: number }[];
  series: { day: string; users: number; spins: number; stars: number }[];
  cohorts: { week: string; size: number; retention: number[] }[];
}

const n = (v: number) => v.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const WD: [string, string][] = [['PENDING', 'Ожидает'], ['PROCESSING', 'В обработке'], ['SENT', 'Отправлено'], ['RECEIVED', 'Получено'], ['REJECTED', 'Отклонено'], ['FAILED', 'Ошибка']];

export function Dashboard() {
  const { data: d } = useGet<Dash>('/admin/dashboard');
  if (!d) return <div className="skeleton" style={{ height: 300 }} />;
  const top = d.funnel[0]?.count || 1;
  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat label="DAU / WAU / MAU" value={`${n(d.dau)} / ${n(d.wau)} / ${n(d.mau)}`} />
        <Stat label="Новые сегодня" value={n(d.newToday)} sub={`за неделю ${n(d.newWeek)}`} />
        <Stat label="Прокруты сегодня" value={n(d.spinsToday)} sub={`всего ${n(d.spinsTotal)}`} />
        <Stat label="Конверсия в выигрыш" value={`${n(d.winRateToday)}%`} />
        <Stat label="Stars сегодня" value={n(d.revenue.day)} sub={`неделя ${n(d.revenue.week)} · месяц ${n(d.revenue.month)}`} />
        <Stat label="Маржа за месяц" value={n(d.revenue.marginMonth)} sub="приход − подарки" />
        <Stat label="ARPU / ARPPU (30 дн)" value={`${n(d.arpu)} / ${n(d.arppu)}`} />
      </div>

      <div className="grid-2">
        <Card title="Новые пользователи, 14 дней">
          <Bars data={d.series.map((s) => ({ x: s.day, y: s.users }))} label="Регистрации" color="var(--c-ice)" />
        </Card>
        <Card title="Прокруты, 14 дней">
          <Bars data={d.series.map((s) => ({ x: s.day, y: s.spins }))} label="Прокруты" />
        </Card>
        <Card title="Выручка Stars, 14 дней">
          <Bars data={d.series.map((s) => ({ x: s.day, y: s.stars }))} label="Stars" color="var(--c-amber)" />
        </Card>
        <Card title="Воронка">
          {d.funnel.map((f) => (
            <div key={f.step} style={{ marginBottom: 8 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span>{f.step}</span>
                <span className="tabular">
                  {n(f.count)} <span className="muted">({Math.round((f.count / top) * 100)}%)</span>
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 4, background: 'rgba(255,255,255,.08)' }}>
                <div style={{ height: 6, borderRadius: 4, width: `${(f.count / top) * 100}%`, background: 'var(--c-gold)' }} />
              </div>
            </div>
          ))}
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Заявки на вывод">
          <div className="grid-stats">
            {WD.map(([k, t]) => (
              <Stat key={k} label={t} value={n(d.withdrawals[k] ?? 0)} />
            ))}
          </div>
        </Card>
        <Card title="Топ рефереров недели">
          <Table rows={d.topReferrers} rowKey={(r) => r.maskedName} columns={[{ key: 'n', title: 'Игрок', render: (r) => r.maskedName }, { key: 'c', title: 'Друзей', align: 'right', render: (r) => r.count }]} />
        </Card>
      </div>

      <Card title="Retention по недельным когортам (доля крутивших в неделю N)">
        <Table
          rows={d.cohorts}
          rowKey={(c) => c.week}
          columns={[
            { key: 'w', title: 'Неделя', render: (c) => c.week },
            { key: 's', title: 'Размер', align: 'right', render: (c) => c.size },
            ...Array.from({ length: 6 }, (_, i) => ({ key: `r${i}`, title: `Н${i + 1}`, align: 'right' as const, render: (c: Dash['cohorts'][number]) => (c.retention[i] === undefined ? '' : c.size === 0 ? '—' : `${c.retention[i]}%`) })),
          ]}
        />
      </Card>
    </div>
  );
}
