import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClockCounterClockwise, Question } from '@phosphor-icons/react';
import { ROAD_CELLS, ROAD_LEVELS, ROAD_LEVEL_IDS, roadMult, roadPayout, type RoadGame, type RoadLevel, type RoadState } from '@fw/shared';
import { patchMe, queryClient, useMe } from '../hooks';
import { get, post, randomKey } from '../lib/api';
import { haptic } from '../lib/tg';
import { errorText, guarded, useApp } from '../store';
import { ScreenHeader, StarIcon } from '../ui/common';
import { GlassModal } from '../ui/glass';
import { RoadBoard, multText } from './RoadBoard';
import './road.css';

const queryKey = ['road'];
const fmt = (n: number) => n.toLocaleString('ru-RU');
/** Дольше самой длинной анимации хода: прыжок и наезд. */
const HOP_MS = 380;
const HIT_MS = 1050;

export function RoadScreen() {
  const query = useQuery({ queryKey, queryFn: () => get<RoadState>('/road'), staleTime: 0, gcTime: 0, refetchOnWindowFocus: true });
  const me = useMe().data;
  const toast = useApp((s) => s.toast);
  const [level, setLevel] = useState<RoadLevel>('MEDIUM');
  const [amount, setAmount] = useState('10');
  /** Законченная партия остаётся на поле, только если её доиграли на этом экране. */
  const [played, setPlayed] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** Анимация последнего хода ещё идёт: кнопки не должны выдать исход раньше неё. */
  const [settling, setSettling] = useState(false);
  const [modal, show] = useState('');
  const pending = useRef<{ signature: string; key: string }>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const s = query.data;
  const coins = s?.coins ?? me?.coins ?? 0;
  const header = <ScreenHeader title="Дорога" coins={coins} />;
  if (!s) return <>{header}<button type="button" className="field" onClick={() => query.refetch()}>{query.isError ? 'Повторить загрузку' : 'Выходим на дорогу…'}</button></>;

  const game = s.game && (s.game.status === 'ACTIVE' || s.game.id === played) ? s.game : null;
  const active = game?.status === 'ACTIVE';
  const shownLevel = game?.level ?? level;
  const fee = game?.fee ?? s.fee;
  const stake = Number(amount);
  const shownStake = active ? game.amount : stake;
  const inRange = stake >= s.minBet && stake <= s.maxBet;
  const valid = inRange && stake <= coins;
  const steps = game?.steps ?? 0;
  const cash = game && steps ? roadPayout(game.amount, roadMult(game.level, steps, fee)) : 0;

  async function send(path: string, body: object) {
    // Один и тот же запрос после обрыва связи уходит с прежним ключом.
    const signature = path + JSON.stringify(body);
    if (pending.current?.signature !== signature) pending.current = { signature, key: randomKey() };
    const { key } = pending.current;
    setBusy(true);
    let pause = HOP_MS;
    try {
      const next = await guarded(() => post<RoadState>(path, { ...body, key }));
      pending.current = undefined;
      await queryClient.cancelQueries({ queryKey });
      if (!alive.current) return;
      if (next.game) setPlayed(next.game.id);
      queryClient.setQueryData(queryKey, next);
      if (next.game && next.game.status !== 'ACTIVE' && !path.endsWith('cash')) setSettling(true);
      patchMe((m) => ({ ...m, coins: next.coins }));
      if (next.game?.status === 'LOST') {
        pause = HIT_MS;
        setTimeout(haptic.error, 450);
      } else if (next.game?.status === 'WON') haptic.success();
      else haptic.light();
    } catch (err) {
      toast(errorText(err), 'error');
      void query.refetch();
    } finally {
      if (alive.current) timer.current = setTimeout(() => { setBusy(false); setSettling(false); }, pause);
    }
  }
  const start = () => {
    if (!busy && !active && valid && s.enabled) void send('/road/start', { level: shownLevel, amount: stake, fee: s.fee });
  };
  const step = () => {
    if (!busy && active) void send('/road/step', { id: game.id, step: steps + 1 });
  };
  const take = () => {
    if (!busy && active && steps) void send('/road/cash', { id: game.id });
  };
  const reset = () => setPlayed(undefined);
  const bet = (n: number) => {
    reset();
    setAmount(String(Math.max(s.minBet, Math.min(s.maxBet, Math.floor(n)))));
  };

  return (
    <div className="road">
      {header}
      <div className="road-line">
        <span>{game ? `Пройдено ${steps} из ${ROAD_LEVELS[game.level].lanes}` : `${ROAD_LEVELS[shownLevel].lanes} полос · до ${multText(roadMult(shownLevel, ROAD_LEVELS[shownLevel].lanes, fee))}`}</span>
        <button type="button" aria-label="История" onClick={() => show('История')}><ClockCounterClockwise size={21} /></button>
        <button type="button" aria-label="Правила" onClick={() => show('Правила')}><Question size={21} /></button>
      </div>
      <div className="road-stage">
        <RoadBoard level={shownLevel} fee={fee} amount={shownStake || 0} game={game} onStep={active ? step : undefined} />
        {game && !active && (
          <div key={game.id} role="status" className={`road-note ${game.status === 'WON' ? 'won' : 'lost'}`}>
            {game.status === 'WON' ? `Забрали ${fmt(game.payout)} ★ · ${multText(roadMult(game.level, game.steps, game.fee))}` : `Сбила машина · −${fmt(game.amount)} ★`}
          </div>
        )}
      </div>

      <div className="seg-ctl road-levels" role="group" aria-label="Сложность">
        {ROAD_LEVEL_IDS.map((id) => (
          <button key={id} type="button" aria-pressed={shownLevel === id} disabled={active || busy} onClick={() => { haptic.tick(); reset(); setLevel(id); }}>{ROAD_LEVELS[id].title}</button>
        ))}
      </div>

      <div className="road-bet">
        <label>
          <StarIcon size={20} />
          <input inputMode="numeric" aria-label="Ставка" placeholder={`От ${s.minBet}`} disabled={active || busy} value={active ? String(game.amount) : amount} onChange={(e) => { reset(); setAmount(e.target.value.replace(/\D/g, '').slice(0, 7)); }} />
        </label>
        <button type="button" aria-label="Половина ставки" disabled={active || busy} onClick={() => bet(stake / 2)}>½</button>
        <button type="button" aria-label="Удвоить ставку" disabled={active || busy} onClick={() => bet(stake * 2)}>2×</button>
        <button type="button" disabled={active || busy} onClick={() => bet(Math.min(coins, s.maxBet))}>Макс</button>
      </div>

      <div className="road-actions">
        {game && (active || settling) ? (
          <>
            <button type="button" className="btn road-cash" disabled={busy || !steps} onClick={take}>{steps ? `Забрать ${fmt(cash)} ★` : 'Забрать'}<small>{steps ? multText(roadMult(game.level, steps, fee)) : 'после первой полосы'}</small></button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={step}>Вперёд<small>{multText(roadMult(game.level, steps + 1, fee))}</small></button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy || !valid || !s.enabled || query.isError} onClick={start}>
            {!s.enabled ? 'Игра временно выключена' : stake < s.minBet ? `Минимум ${fmt(s.minBet)} ★` : stake > s.maxBet ? `Максимум ${fmt(s.maxBet)} ★` : !valid ? 'Недостаточно звёзд' : `${game ? 'Ещё раз' : 'Начать игру'} · ${fmt(stake)} ★`}
          </button>
        )}
      </div>

      <GlassModal className="road-modal" title={modal} open={!!modal} onClose={() => show('')}>
        {modal === 'Правила' && <Rules game={game} fee={fee} />}
        {modal === 'История' && (s.history.length ? s.history.map((h) => (
          <div key={h.id} className="road-row">
            <span>{ROAD_LEVELS[h.level].title} · {fmt(h.amount)} ★</span>
            <b className={h.payout ? 'text-[#5fdc7e]' : 'text-danger'}>{h.payout ? `+${fmt(h.payout)} ★ · ${multText(h.mult)}` : `−${fmt(h.amount)} ★`}</b>
          </div>
        )) : 'Пока пусто')}
      </GlassModal>
    </div>
  );
}

function Rules({ game, fee }: { game: RoadGame | null; fee: number }) {
  return (
    <>
      <p>Поставьте звёзды и переходите дорогу по одной полосе. С каждой полосой множитель растёт, забрать выигрыш можно после любой из них. Если собьёт машина, ставка сгорает.</p>
      <p>Чем выше сложность, тем больше множители и тем чаще машины:</p>
      {ROAD_LEVEL_IDS.map((id) => {
        const { title, cars, lanes } = ROAD_LEVELS[id];
        return <div key={id} className="road-row"><span>{title}</span><b>{Math.round((1 - cars / ROAD_CELLS) * 100)}% · до {multText(roadMult(id, lanes, fee))}</b></div>;
      })}
      <p className="mt-3">Процент — шанс пройти первую полосу; дальше он понемногу снижается. Комиссия {fee}% уже учтена в множителях: на дистанции игра в пользу сервиса.</p>
      <p>Полосу с машиной сервер выбирает до первого шага и сразу показывает хеш партии. После игры открывается ключ: по нему можно проверить, что результат не меняли.</p>
      {game && (
        <div className="mono">
          <div>Хеш: {game.hash}</div>
          {game.seed && <div>Ключ: {game.seed}</div>}
          {game.seed && <div>{game.crash ? `Машина была на полосе ${game.crash}` : 'Машин на пути не было'}</div>}
        </div>
      )}
    </>
  );
}
