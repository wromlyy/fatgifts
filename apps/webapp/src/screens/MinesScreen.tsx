import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClockCounterClockwise, Minus, Plus, Question } from '@phosphor-icons/react';
import { MINES_CELLS, minesMult, minesPayout, minesSurvive, type MinesGame, type MinesState } from '@fw/shared';
import { patchMe, queryClient, useInventory, useMe } from '../hooks';
import { get, post, randomKey } from '../lib/api';
import { haptic } from '../lib/tg';
import { errorText, guarded, useApp } from '../store';
import { PrizeImage, ScreenHeader, StarIcon } from '../ui/common';
import { GlassModal } from '../ui/glass';
import { GoldBurst } from '../ui/motion';
import { Sticker } from '../ui/Sticker';
import { StakeSheet, giftPrize, itemGift } from './StakeSheet';
import './mines.css';

const queryKey = ['mines'];
const bombUrl = './games/mines-bomb.webp';
const capUrl = './games/mines-cap.webp';
const fmt = (n: number) => n.toLocaleString('ru-RU');
const multText = (m: number) => `×${(m / 100).toLocaleString('ru-RU', { maximumFractionDigits: m < 1000 ? 2 : m < 10_000 ? 1 : 0 })}`;
const plural = (n: number, [one, few, many]: [string, string, string]) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
const minesText = (n: number) => `${n} ${plural(n, ['мина', 'мины', 'мин'])}`;
const cells = Array.from({ length: MINES_CELLS }, (_, i) => i);

export function MinesScreen() {
  const query = useQuery({ queryKey, queryFn: () => get<MinesState>('/mines'), staleTime: 0, gcTime: 0, refetchOnWindowFocus: true });
  const me = useMe().data;
  const inventory = useInventory().data;
  const toast = useApp((s) => s.toast);
  const setTopup = useApp((s) => s.setTopup);
  const [count, setCount] = useState(3);
  const [amount, setAmount] = useState('10');
  const [itemId, setItem] = useState('');
  const [sheet, setSheet] = useState(false);
  const [modal, show] = useState('');
  const [busy, setBusy] = useState(false);
  /** Клетка, ответа по которой ещё ждём. */
  const [waiting, setWaiting] = useState<number>();
  /** Законченная партия остаётся на поле, только если её доиграли на этом экране. */
  const [played, setPlayed] = useState<string>();
  const pending = useRef<{ signature: string; key: string }>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const s = query.data;
  const coins = me?.coins ?? s?.coins ?? 0;
  const header = <ScreenHeader title="Мины" coins={coins} />;
  if (!s)
    return (
      <>
        {header}
        <button type="button" className="field" onClick={() => query.refetch()}>
          {query.isError ? 'Повторить загрузку' : 'Прячем мины…'}
        </button>
      </>
    );

  const game = s.game && (s.game.status === 'ACTIVE' || s.game.id === played) ? s.game : null;
  const active = game?.status === 'ACTIVE';
  const items = inventory?.items.filter((i) => i.status === 'OWNED' && i.prize.coinValue >= s.minBet && i.prize.coinValue <= s.maxBet) ?? [];
  const item = active ? undefined : items.find((i) => i.id === itemId);
  const mines = active ? game.mines : Math.max(s.minMines, Math.min(s.maxMines, count));
  const stake = active ? game.amount : (item?.prize.coinValue ?? Number(amount));
  const stakeGift = active ? game.stake : item && itemGift(item);
  const steps = active ? game.opened.length : 0;
  const bet = active ? game : { mines, amount: stake, rtp: s.rtps[mines - 1], maxWin: s.maxWin };
  const total = MINES_CELLS - mines;
  const cash = steps ? minesPayout(bet, steps) : 0;
  const canCash = cash > stake;
  const problem = stake < s.minBet ? `Ставка от ${fmt(s.minBet)} ★` : stake > s.maxBet ? `Ставка до ${fmt(s.maxBet)} ★` : null;
  const poor = !item && !problem && stake > coins;
  const over = game && !active ? game : null;

  /** Любая правка ставки или мин убирает прошлую партию с поля. */
  const edit = (fn: () => void) => {
    if (busy || active) return;
    setPlayed(undefined);
    fn();
  };
  const setMines = (n: number) =>
    edit(() => {
      haptic.tick();
      setCount(Math.max(s.minMines, Math.min(s.maxMines, n)));
    });

  async function send(path: string, body: object, cell?: number) {
    if (busy) return;
    // Один и тот же запрос после обрыва связи уходит с прежним ключом.
    const signature = path + JSON.stringify(body);
    if (pending.current?.signature !== signature) pending.current = { signature, key: randomKey() };
    const { key } = pending.current;
    setBusy(true);
    setWaiting(cell);
    try {
      const next = await guarded(() => post<MinesState>(path, { ...body, key }));
      pending.current = undefined;
      await queryClient.cancelQueries({ queryKey });
      patchMe((m) => ({ ...m, coins: next.coins }));
      if (path === '/mines/start' && next.game?.stake) void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      if (!alive.current) return;
      if (next.game) setPlayed(next.game.id);
      if (path === '/mines/start') setItem('');
      queryClient.setQueryData(queryKey, next);
      if (next.game?.status === 'LOST') haptic.error();
      else if (next.game?.status === 'WON') haptic.success();
      else haptic.light();
    } catch (err) {
      toast(errorText(err), 'error');
      void query.refetch();
    } finally {
      if (alive.current) {
        setBusy(false);
        setWaiting(undefined);
      }
    }
  }
  const start = () => void send('/mines/start', { mines, amount: stake, rtp: bet.rtp, maxWin: bet.maxWin, gift: item?.id });
  const open = (cell: number) => {
    if (active && !game.opened.includes(cell)) void send('/mines/open', { id: game.id, cell }, cell);
  };
  const random = () => {
    const free = cells.filter((c) => !game?.opened.includes(c));
    open(free[Math.floor(Math.random() * free.length)]);
  };

  const quick = [...new Set([1, 3, 5, 10, 24].map((n) => Math.max(s.minMines, Math.min(s.maxMines, n))))];
  // Пять ближайших шагов: последний открытый и следующие.
  const from = Math.max(1, Math.min(steps || 1, total - 4));
  const ladder = Array.from({ length: Math.min(5, total) }, (_, i) => from + i);

  return (
    <div className="upg mines">
      {header}
      <div className="upg-line">
        <span>{s.enabled ? `Ставка от ${fmt(s.minBet)} до ${fmt(s.maxBet)} ★` : 'Игра временно выключена'}</span>
        <button type="button" aria-label="История" onClick={() => show('История')}><ClockCounterClockwise size={21} /></button>
        <button type="button" aria-label="Правила" onClick={() => show('Правила')}><Question size={21} /></button>
      </div>

      <div className="upg-layout">
        <div className={`mines-board framed${over?.status === 'LOST' ? ' boom' : ''}`}>
          <div className="mines-grid" role="group" aria-label={active ? `Поле, ${minesText(mines)}` : 'Поле'}>
            {cells.map((c) => <Cell key={c} index={c} game={game} waiting={waiting === c} disabled={!active || busy} onOpen={() => open(c)} />)}
          </div>
          {over && (
            <div className={`mines-end ${over.status === 'WON' ? 'win' : 'lose'}`} role="status">
              <b>{over.status === 'WON' ? multText(over.payout >= over.maxWin ? Math.floor((over.payout * 100) / over.amount) : minesMult(over.mines, over.opened.length, over.rtp)) : 'Бум!'}</b>
              <span>{over.status === 'WON' ? `+${fmt(over.payout)} ★` : `−${over.stake?.name ?? `${fmt(over.amount)} ★`}`}</span>
            </div>
          )}
          {over?.status === 'WON' && <GoldBurst play />}
        </div>

        <div className="upg-panel">
          <div className="mines-ladder" aria-label="Множители по шагам">
            {ladder.map((k) => {
              const pay = minesPayout(bet, k);
              return (
                <span key={k} className={k <= steps ? 'done' : k === steps + 1 ? 'next' : ''}>
                  <small>{k}</small>
                  <b>{pay >= bet.maxWin ? 'макс' : multText(minesMult(mines, k, bet.rtp))}</b>
                </span>
              );
            })}
          </div>

          {active ? (
            <div className="mines-info">
              <span>{stakeGift ? <PrizeImage prize={giftPrize(stakeGift)} size={34} /> : <StarIcon size={22} />}{stakeGift?.name ?? fmt(stake)}</span>
              <span><img src={bombUrl} alt="" width={26} height={26} />{minesText(mines)}</span>
              <button type="button" className="btn btn-tint btn-sm" disabled={busy} onClick={random}>Наугад</button>
            </div>
          ) : (
            <>
              <div className="mines-set">
                <button type="button" className="mines-stake" disabled={busy} onClick={() => setSheet(true)}>
                  <small>Ставка</small>
                  <span>{stakeGift ? <PrizeImage prize={giftPrize(stakeGift)} size={34} /> : <StarIcon size={22} />}<b>{stakeGift?.name ?? (amount ? fmt(stake) : '—')}</b></span>
                </button>
                <div className="mines-count">
                  <button type="button" aria-label="Меньше мин" disabled={busy || mines <= s.minMines} onClick={() => setMines(mines - 1)}><Minus size={20} weight="bold" /></button>
                  <span aria-live="polite"><small>Мины</small><b>{mines}</b></span>
                  <button type="button" aria-label="Больше мин" disabled={busy || mines >= s.maxMines} onClick={() => setMines(mines + 1)}><Plus size={20} weight="bold" /></button>
                </div>
              </div>
              <div className="upg-quick">
                {quick.map((n) => <button key={n} type="button" aria-label={minesText(n)} aria-pressed={mines === n} disabled={busy} onClick={() => setMines(n)}>{n}</button>)}
              </div>
            </>
          )}

          {active ? (
            <button type="button" className="btn btn-primary upg-go" disabled={busy || !canCash} onClick={() => void send('/mines/cash', { id: game.id })}>
              {canCash ? `Забрать ${fmt(cash)} ★` : steps ? 'Откройте ещё кепку' : 'Откройте клетку'}
            </button>
          ) : (
            <button type="button" className="btn btn-primary upg-go" disabled={busy || !s.enabled || !!problem} onClick={poor ? () => setTopup('balance') : start}>
              {!s.enabled ? 'Игра временно выключена' : problem ?? (poor ? 'Не хватает звёзд, пополнить' : stakeGift ? `Поставить: ${stakeGift.name}` : `${over ? 'Ещё раз' : 'Играть'} за ${fmt(stake)} ★`)}
            </button>
          )}
          <p className="upg-note">{active ? `Следующая кепка: ${fmt(minesPayout(bet, steps + 1))} ★` : over ? (over.status === 'WON' ? `Вы забрали ${fmt(over.payout)} ★` : `Мина. Кепок открыто: ${over.opened.length - 1}`) : 'Больше мин, больше выигрыш'}</p>
        </div>
      </div>

      <StakeSheet
        open={sheet} onClose={() => setSheet(false)} min={s.minBet} max={s.maxBet} coins={coins} items={items} itemId={itemId} amount={amount}
        onAmount={(v) => edit(() => { setItem(''); setAmount(v); })} onItem={(id) => edit(() => setItem(id))}
      />

      <GlassModal className="road-modal" title={modal} open={!!modal} onClose={() => show('')}>
        {modal === 'Правила' && <Rules mines={mines} rtp={bet.rtp} maxWin={bet.maxWin} game={s.game} />}
        {modal === 'История' &&
          (s.history.length
            ? s.history.map((h) => (
                <div key={h.id} className="road-row">
                  <span>{h.stake ?? `${fmt(h.amount)} ★`}<small className="block text-muted">{minesText(h.mines)}, открыто {h.opened}</small></span>
                  <b className={h.payout ? 'text-success' : 'text-danger'}>{h.payout ? `+${fmt(h.payout)} ★` : `−${fmt(h.amount)} ★`}</b>
                </div>
              ))
            : 'Пока пусто')}
      </GlassModal>
    </div>
  );
}

function Cell({ index, game, waiting, disabled, onOpen }: { index: number; game: MinesGame | null; waiting: boolean; disabled: boolean; onOpen(): void }) {
  const opened = game?.opened.includes(index) ?? false;
  const mine = game?.field?.includes(index) ?? false;
  const over = !!game && game.status !== 'ACTIVE';
  const face = opened || over;
  const name = `Клетка ${index + 1}`;
  return (
    <button
      type="button" className={`mines-cell${face ? ' face' : ''}${opened ? ' mine-open' : ''}${mine && opened ? ' hit' : ''}${waiting ? ' wait' : ''}`}
      style={{ '--i': index } as CSSProperties} disabled={disabled || face} aria-label={face ? `${name}: ${mine ? 'мина' : 'кепка'}` : name} onClick={onOpen}
    >
      {face && <Sticker key={mine ? 'b' : 'c'} src={mine ? bombUrl : capUrl} size={52} alt="" />}
    </button>
  );
}

function Rules({ mines, rtp, maxWin, game }: { mines: number; rtp: number; maxWin: number; game: MinesGame | null }) {
  const first = (1 - minesSurvive(mines, 1)) * 100;
  return (
    <>
      <p>На поле 25 клеток. Вы выбираете, под сколькими спрятаны мины, под остальными лежат кепки. Каждая кепка увеличивает выигрыш, мина сжигает ставку.</p>
      <p>Забрать звёзды можно в любой момент, когда выигрыш больше ставки. Самый большой выигрыш {fmt(maxWin)} ★, на нём партия заканчивается сама.</p>
      <p>Шанс наткнуться на мину равен числу мин, делённому на число закрытых клеток. Сейчас это {minesText(mines)} из 25, или {first}% на первом ходу. Игрокам в среднем возвращается {rtp.toLocaleString('ru-RU')}% ставок. Ставьте столько, сколько не жалко проиграть.</p>
      <p>Мины расставлены до первого хода и не двигаются. Хеш поля виден сразу, поле и ключ открываются после партии: SHA-256 от строки «номера мин через запятую:ключ» должен совпасть с хешем. Клетки считаются с 0, слева направо и сверху вниз.</p>
      {game && (
        <div className="mono">
          <div>Хеш: {game.hash}</div>
          {game.field && <div>Мины: {game.field.join(',')}</div>}
          {game.seed && <div>Ключ: {game.seed}</div>}
        </div>
      )}
    </>
  );
}
