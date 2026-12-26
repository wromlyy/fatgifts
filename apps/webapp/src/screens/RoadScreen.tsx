import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClockCounterClockwise, Gift, Question } from '@phosphor-icons/react';
import { ROAD_LEVELS, ROAD_LEVEL_IDS, roadPayout, type RoadGame, type RoadGift, type RoadLevel, type RoadState } from '@fw/shared';
import { patchMe, queryClient, useInventory, useMe } from '../hooks';
import { get, post, randomKey } from '../lib/api';
import { haptic } from '../lib/tg';
import { errorText, guarded, useApp } from '../store';
import { PrizeImage, ScreenHeader, StarIcon } from '../ui/common';
import { GlassModal } from '../ui/glass';
import { RoadBoard, multText } from './RoadBoard';
import './road.css';

const queryKey = ['road'];
const fmt = (n: number) => n.toLocaleString('ru-RU');
/** Дольше самой длинной анимации хода: прыжок и наезд. */
const HOP_MS = 380;
const HIT_MS = 1500;

function useWide() {
  const [wide, set] = useState(() => window.matchMedia('(min-width: 900px)').matches);
  useEffect(() => {
    const q = window.matchMedia('(min-width: 900px)');
    const update = () => set(q.matches);
    q.addEventListener('change', update);
    return () => q.removeEventListener('change', update);
  }, []);
  return wide;
}

/** «Кольцо + 58 ★», «Мишка» или «158 ★». */
const prizeText = (gift: RoadGift | null | undefined, coins: number) => [gift?.name, (coins > 0 || !gift) && `${fmt(coins)} ★`].filter(Boolean).join(' + ');

export function RoadScreen() {
  const query = useQuery({ queryKey, queryFn: () => get<RoadState>('/road'), staleTime: 0, gcTime: 0, refetchOnWindowFocus: true });
  const me = useMe().data;
  const inventory = useInventory().data;
  const wide = useWide();
  const toast = useApp((s) => s.toast);
  const setTopup = useApp((s) => s.setTopup);
  const [level, setLevel] = useState<RoadLevel>('MEDIUM');
  const [amount, setAmount] = useState('10');
  const [giftMode, setGiftMode] = useState(false);
  const [selected, select] = useState('');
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
  if (!s)
    return (
      <>
        {header}
        <button type="button" className="field" onClick={() => query.refetch()}>
          {query.isError ? 'Повторить загрузку' : 'Выходим на дорогу…'}
        </button>
      </>
    );

  const game = s.game && (s.game.status === 'ACTIVE' || s.game.id === played) ? s.game : null;
  const active = game?.status === 'ACTIVE';
  const shownLevel = game?.level ?? level;
  const mults = game?.mults ?? s.mults[shownLevel];
  const items = inventory?.items.filter((i) => i.status === 'OWNED' && i.prize.coinValue >= s.minBet && i.prize.coinValue <= s.maxBet) ?? [];
  const item = giftMode ? items.find((i) => i.id === selected) : undefined;
  const stake = giftMode ? (item?.prize.coinValue ?? 0) : Number(amount);
  const shownStake = game ? game.amount : stake || s.minBet;
  const inRange = stake >= s.minBet && stake <= s.maxBet;
  const poor = inRange && !giftMode && stake > coins;
  const valid = inRange && !poor;
  const steps = game?.steps ?? 0;
  const cash = game && steps ? roadPayout(game.amount, mults[steps - 1]) : 0;
  const cashGift = game && steps ? game.prizes[steps - 1] : null;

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
      if (path === '/road/start') select('');
      if (next.game?.stake || next.game?.won?.gift) void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      patchMe((m) => ({ ...m, coins: next.coins }));
      if (next.game?.status === 'LOST') {
        pause = HIT_MS;
        setTimeout(haptic.error, 650);
      } else if (next.game?.status === 'WON') haptic.success();
      else haptic.light();
    } catch (err) {
      toast(errorText(err), 'error');
      void query.refetch();
    } finally {
      if (alive.current)
        timer.current = setTimeout(() => {
          setBusy(false);
          setSettling(false);
        }, pause);
    }
  }
  const start = () => {
    if (!busy && !active && valid && s.enabled) void send('/road/start', { level: shownLevel, amount: stake, mults: s.mults[shownLevel], gift: item?.id });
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
      <div className="road-layout">
        <div className="road-line">
          <span>{game ? `Пройдено ${steps} из ${ROAD_LEVELS[game.level].lanes}` : `${ROAD_LEVELS[shownLevel].lanes} полос · до ${multText(mults[mults.length - 1])}`}</span>
          <button type="button" aria-label="История" onClick={() => show('История')}>
            <ClockCounterClockwise size={21} />
          </button>
          <button type="button" aria-label="Правила" onClick={() => show('Правила')}>
            <Question size={21} />
          </button>
        </div>
        <div className="road-stage">
          <RoadBoard level={shownLevel} mults={mults} amount={shownStake} gifts={s.gifts} wide={wide} game={game} onStep={active ? step : undefined} />
          {game && !active && (
            <div key={game.id} role="status" className={`road-note ${game.status === 'WON' ? 'won' : 'lost'}`}>
              {game.status === 'WON' ? `Ваш выигрыш: ${prizeText(game.won?.gift, game.won?.coins ?? game.payout)}` : `Сбила машина · −${prizeText(game.stake, game.stake ? 0 : game.amount)}`}
            </div>
          )}
        </div>

        <div className="road-panel">
          <div className="seg-ctl road-levels" role="group" aria-label="Сложность">
            {ROAD_LEVEL_IDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={shownLevel === id}
                disabled={active || busy}
                onClick={() => {
                  haptic.tick();
                  reset();
                  setLevel(id);
                }}
              >
                {ROAD_LEVELS[id].title}
              </button>
            ))}
          </div>

          {giftMode && !active ? (
            <div className="road-gifts" role="group" aria-label="Подарок для ставки">
              <button
                type="button"
                className="road-swap"
                disabled={busy}
                onClick={() => {
                  reset();
                  setGiftMode(false);
                }}
              >
                <StarIcon size={24} />
                Звёзды
              </button>
              {items.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  aria-label={`${i.prize.name}, ${i.prize.coinValue} звёзд`}
                  aria-pressed={selected === i.id}
                  disabled={busy}
                  onClick={() => {
                    haptic.tick();
                    reset();
                    select(i.id);
                  }}
                >
                  <PrizeImage prize={i.prize} size={38} />
                  {fmt(i.prize.coinValue)} ★
                </button>
              ))}
              {!items.length && (
                <span>
                  В инвентаре нет подарков от {fmt(s.minBet)} до {fmt(s.maxBet)} ★
                </span>
              )}
            </div>
          ) : (
            <div className="road-bet">
              <label>
                {active && game.stake ? <img src={game.stake.imageUrl} alt={game.stake.name} width={28} height={28} /> : <StarIcon size={20} />}
                <input
                  inputMode="numeric"
                  aria-label="Ставка"
                  placeholder={`От ${s.minBet}`}
                  disabled={active || busy}
                  value={active ? String(game.amount) : amount}
                  onChange={(e) => {
                    reset();
                    setAmount(e.target.value.replace(/\D/g, '').slice(0, 7));
                  }}
                />
              </label>
              <button type="button" aria-label="Половина ставки" disabled={active || busy} onClick={() => bet(stake / 2)}>
                ½
              </button>
              <button type="button" aria-label="Удвоить ставку" disabled={active || busy} onClick={() => bet(stake * 2)}>
                2×
              </button>
              <button type="button" disabled={active || busy} onClick={() => bet(Math.min(coins, s.maxBet))}>
                Макс
              </button>
              <button
                type="button"
                className="road-swap"
                aria-label="Поставить подарок из инвентаря"
                disabled={active || busy}
                onClick={() => {
                  reset();
                  setGiftMode(true);
                }}
              >
                <Gift size={22} weight="fill" />
              </button>
            </div>
          )}

          <div className={`road-actions${game && (active || settling) ? ' active' : ''}`}>
            {game && (active || settling) ? (
              <>
                <button type="button" className="btn road-cash" disabled={busy || !steps} onClick={take}>
                  <span className="road-prize">
                    Забрать{cashGift && <img src={cashGift.imageUrl} alt={cashGift.name} width={26} height={26} />}
                    {steps > 0 && cash > (cashGift?.value ?? 0) && (
                      <>
                        {cashGift && '+'} {fmt(cash - (cashGift?.value ?? 0))} ★
                      </>
                    )}
                  </span>
                  <small>{steps ? `${multText(mults[steps - 1])} · всего ${fmt(cash)} ★` : 'после первой полосы'}</small>
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={step}>
                  Вперёд<small>{multText(mults[steps] ?? mults[steps - 1])}</small>
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary" disabled={busy || !(valid || poor) || !s.enabled || query.isError} onClick={poor ? () => setTopup('balance') : start}>
                {!s.enabled
                  ? 'Игра временно выключена'
                  : giftMode && !item
                    ? 'Выберите подарок'
                    : stake < s.minBet
                      ? `Минимум ${fmt(s.minBet)} ★`
                      : stake > s.maxBet
                        ? `Максимум ${fmt(s.maxBet)} ★`
                        : !valid
                          ? 'Не хватает звёзд · Пополнить'
                          : `${game ? 'Ещё раз' : 'Начать игру'} · ${prizeText(item && { ...item.prize, value: stake }, item ? 0 : stake)}`}
              </button>
            )}
          </div>
        </div>
      </div>

      <GlassModal className="road-modal" title={modal} open={!!modal} onClose={() => show('')}>
        {modal === 'Правила' && <Rules game={game} state={s} />}
        {modal === 'История' &&
          (s.history.length
            ? s.history.map((h) => (
                <div key={h.id} className="road-row">
                  <span>
                    {ROAD_LEVELS[h.level].title} · {fmt(h.amount)} ★{h.gift && <small className="block text-muted">с подарком «{h.gift}»</small>}
                  </span>
                  <b className={h.payout ? 'text-[#5fdc7e]' : 'text-danger'}>{h.payout ? `+${fmt(h.payout)} ★ · ${multText(h.mult)}` : `−${fmt(h.amount)} ★`}</b>
                </div>
              ))
            : 'Пока пусто')}
      </GlassModal>
    </div>
  );
}

function Rules({ game, state }: { game: RoadGame | null; state: RoadState }) {
  return (
    <>
      <p>Поставьте звёзды или подарок из инвентаря и переходите дорогу по одной полосе. С каждой полосой множитель растёт, забрать выигрыш можно после любой из них. Если собьёт машина, ставка сгорает.</p>
      <p>На полосе лежит подарок, который вы получите, если заберёте выигрыш там. Подарок попадёт в инвентарь, а остаток до полной суммы придёт звёздами. Если подарок к этому моменту закончится, вся сумма придёт звёздами. Ставка подарком считается по его цене в инвентаре.</p>
      <p>Чем выше сложность, тем больше множители и тем чаще машины:</p>
      {ROAD_LEVEL_IDS.map((id) => (
        <div key={id} className="road-row">
          <span>{ROAD_LEVELS[id].title}</span>
          <b>
            {ROAD_LEVELS[id].lanes} полос · до {multText(state.mults[id][ROAD_LEVELS[id].lanes - 1])}
          </b>
        </div>
      ))}
      <p className="mt-3">Множитель не равен шансу дойти: на дистанции игра в пользу сервиса. Ставьте столько, сколько не жалко проиграть.</p>
      <p>Полосу с машиной сервер выбирает до первого шага и сразу показывает хеш партии. После игры открывается ключ. SHA-256 от строки «полоса:ключ» (полоса 0, если машин не было) должен совпасть с хешем: значит, результат не меняли.</p>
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
