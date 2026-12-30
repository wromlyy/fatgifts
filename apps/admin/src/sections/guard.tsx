import { useEffect, useState } from 'react';
import type { GameSettings } from '@fw/shared';
import { Btn, Card, Input, NumberInput } from '../ui';
import { put } from '../api';
import { useAct, useGet } from '../lib';

type Who = { telegramId: string; username: string | null; firstName: string | null };
type Players = { blocked: Who[]; top: (Who & { net: number; games: number })[] };
const fmt = (n: number) => n.toLocaleString('ru-RU');
const refresh = ['/admin/settings', '/admin/games/players'];

function Name({ who }: { who: Who }) {
  return <b>{who.username ? `@${who.username}` : who.firstName ?? 'Без имени'}<small className="muted">ID {who.telegramId}</small></b>;
}

/** «Защита игр»: кому игры закрыты, дневной предел выигрыша, кто больше всех выиграл. */
export function Guard() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const { data: players } = useGet<Players>('/admin/games/players');
  const [who, setWho] = useState('');
  const [limit, setLimit] = useState<number | null>(0);
  const { busy, run } = useAct();
  const saved = data?.games;
  useEffect(() => setLimit(saved?.dayWin ?? 0), [saved]);
  if (!saved || !players) return <div className="skeleton" style={{ height: 300 }} />;

  const block = async (name: string) => {
    if (await run(() => put('/admin/settings/games', { blocked: [...saved.blocked, name] }), 'Игры закрыты', refresh)) setWho('');
  };
  const wrong = limit === null || !Number.isInteger(limit) || limit < 0;

  return (
    <div className="stack">
      <Card title="Запрет на игры">
        <p className="muted">Игрок не сможет делать ставки в «Дороге», «Минах», «Апгрейде» и «Арене» и увидит сообщение «Игры для вас закрыты». Звёзды и подарки у него останутся, начатую партию он доиграет.</p>
        <form className="row upg-fill" onSubmit={(e) => { e.preventDefault(); if (who.trim() && !busy) void block(who); }}>
          <Input label="Telegram ID или @username" value={who} onChange={(e) => setWho(e.target.value)} autoCapitalize="off" autoCorrect="off" />
          <Btn type="submit" variant="gold" disabled={busy || !who.trim()}>Закрыть игры</Btn>
        </form>
        <div className="guard-list">
          {players.blocked.map((p) => (
            <div key={p.telegramId}>
              <Name who={p} />
              <Btn disabled={busy} onClick={() => run(() => put('/admin/settings/games', { blocked: saved.blocked.filter((id) => id !== p.telegramId) }), 'Игры снова открыты', refresh)}>Открыть</Btn>
            </div>
          ))}
          {!players.blocked.length && <p className="muted">Пока никого</p>}
        </div>
      </Card>

      <Card title="Предел выигрыша в день">
        <p className="muted">Когда игрок за день выиграл у вас столько звёзд (выигрыши минус ставки), новые ставки не принимаются до завтра. Действует в «Дороге», «Минах» и «Апгрейде». День начинается в 6:00 по Бишкеку. Одна крупная победа может перешагнуть предел, её размер ограничивает «Самый большой выигрыш» в настройках игры.</p>
        <div className="row upg-fill">
          <NumberInput label="Звёзд в день на игрока, 0 — без предела" value={limit} min={0} onChange={setLimit} />
          <Btn variant="gold" disabled={busy || wrong || limit === saved.dayWin} onClick={() => run(() => put('/admin/settings/games', { dayWin: limit }), 'Предел сохранён', refresh)}>Сохранить</Btn>
        </div>
      </Card>

      <Card title="Кто больше всех выиграл за 7 дней">
        <p className="muted">Выигрыши минус ставки в «Дороге», «Минах» и «Апгрейде».</p>
        <div className="guard-list">
          {players.top.map((p) => (
            <div key={p.telegramId}>
              <Name who={p} />
              <span><b className="bad">+{fmt(p.net)}{'\u00a0'}★</b><small className="muted">игр: {fmt(p.games)}</small></span>
              {saved.blocked.includes(p.telegramId) ? <small className="muted">закрыто</small> : <Btn disabled={busy} onClick={() => void block(p.telegramId)}>Закрыть</Btn>}
            </div>
          ))}
          {!players.top.length && <p className="muted">За неделю никто не в плюсе</p>}
        </div>
      </Card>
    </div>
  );
}
