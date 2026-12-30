import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ClockCounterClockwise, Plus, Question, X } from '@phosphor-icons/react';
import { UPGRADE_SCALE, upgradeChance, upgradeProblem, upgradeRange, upgradeRtp, upgradeValue, type RoadGift, type UpgradeGame, type UpgradeState } from '@fw/shared';
import { patchMe, queryClient, useInventory, useMe } from '../hooks';
import { get, post, randomKey } from '../lib/api';
import { isLite, reducedMotion } from '../lib/perf';
import { haptic } from '../lib/tg';
import { errorText, guarded, useApp } from '../store';
import { PrizeImage, ScreenHeader, StarIcon, backdropVars } from '../ui/common';
import { GlassModal, GlassSheet } from '../ui/glass';
import { GoldBurst } from '../ui/motion';
import { WheelDecor } from '../ui/Season';
import './upgrade.css';

const queryKey = ['upgrade'];
const fmt = (n: number) => n.toLocaleString('ru-RU');
const pct = (chance: number) => `${(chance / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: chance < 100 ? 4 : 2 })}%`;
const multText = (m: number) => `×${(m / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}`;
const QUICK = [200, 300, 500, 1000, 2500];
/** Кнопки множителей: при своей таблице шансов — до пяти её строк, равномерно. */
const quickMults = (s: UpgradeState) => {
  if (!s.byOdds) return QUICK;
  const all = s.odds.map((o) => o.mult).sort((a, b) => a - b);
  return all.length <= 5 ? all : [0, 1, 2, 3, 4].map((i) => all[Math.round((i * (all.length - 1)) / 4)]);
};
const SPIN_MS = reducedMotion ? 300 : 5200;

/** Ползунок логарифмический: ×1,2…×3 занимает столько же места, сколько ×20…×50. */
const toSlider = (mult: number, { min, max }: { min: number; max: number }) => (max > min ? Math.max(0, Math.min(1000, (Math.log(mult / min) / Math.log(max / min)) * 1000)) : 0);
const fromSlider = (v: number, { min, max }: { min: number; max: number }) => {
  const raw = min * (max / min) ** (v / 1000);
  const step = raw < 300 ? 5 : raw < 1000 ? 10 : raw < 3000 ? 50 : 100;
  return Math.max(min, Math.min(max, v >= 1000 ? max : v <= 0 ? min : Math.round(raw / step) * step));
};

const giftPrize = (g: RoadGift) => ({ name: g.name, imageUrl: g.imageUrl, slug: g.slug, type: 'REAL' });

export function UpgradeScreen() {
  const query = useQuery({ queryKey, queryFn: () => get<UpgradeState>('/upgrade'), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const me = useMe().data;
  const inventory = useInventory().data;
  const season = useApp((s) => s.season);
  const toast = useApp((s) => s.toast);
  const setTopup = useApp((s) => s.setTopup);
  const [amount, setAmount] = useState('10');
  const [itemId, setItem] = useState('');
  const [targetId, setTarget] = useState('');
  const [mult, setMult] = useState(200);
  const [sheet, setSheet] = useState<'stake' | 'target' | null>(null);
  const [modal, show] = useState('');
  const [busy, setBusy] = useState(false);
  /** Сыгранная игра на экране: пока result = null, крутится стрелка. */
  const [game, setGame] = useState<UpgradeGame | null>(null);
  const [done, setDone] = useState(false);
  const angle = useRef(0);
  const [turn, setTurn] = useState(0);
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
  const header = <ScreenHeader title="Апгрейд" coins={coins} />;
  if (!s)
    return (
      <>
        {header}
        <button type="button" className="field" onClick={() => query.refetch()}>
          {query.isError ? 'Повторить загрузку' : 'Готовим круг…'}
        </button>
      </>
    );

  const items = inventory?.items.filter((i) => i.status === 'OWNED' && i.prize.coinValue >= s.minBet && i.prize.coinValue <= s.maxBet) ?? [];
  const item = items.find((i) => i.id === itemId);
  // Пока крутится и показан итог, квадраты и шанс берутся из самой игры.
  const stake = game ? game.stake : (item?.prize.coinValue ?? Number(amount));
  const stakeGift: RoadGift | undefined = game ? game.stakeGift : item && { id: item.id, slug: item.prize.slug, name: item.prize.name, imageUrl: item.prize.imageUrl, value: item.prize.coinValue };
  const target = game ? game.target : s.gifts.find((g) => g.id === targetId);
  const range = upgradeRange(stake, s);
  const value = game ? game.value : (target?.value ?? upgradeValue(stake, Math.max(range.min, Math.min(range.max, mult))));
  const shownMult = stake > 0 ? Math.round((value * 100) / stake) : mult;
  const chance = game ? game.chance : upgradeChance(stake, value, s);
  const problem = upgradeProblem(stake, value, s);
  const poor = !item && stake > coins;

  /** Любая правка ставки или цели убирает прошлый итог. */
  const edit = (fn: () => void) => {
    if (busy) return;
    if (game) {
      // Проигранный подарок уже не выбрать, остальное остаётся как было.
      setGame(null);
      setDone(false);
      if (game.stakeGift) setItem('');
    }
    fn();
  };
  const pickMult = (m: number) =>
    edit(() => {
      setTarget('');
      setMult(m);
    });

  async function play() {
    if (busy || !s) return;
    const again = game;
    const bet = { stake, value, gift: again ? undefined : item?.id, target: target?.id, chance: again ? upgradeChance(stake, value, s) : chance, hash: s.hash };
    const signature = JSON.stringify(bet);
    if (pending.current?.signature !== signature) pending.current = { signature, key: randomKey() };
    const { key } = pending.current;
    setBusy(true);
    setDone(false);
    haptic.light();
    try {
      const next = await guarded(() => post<UpgradeState>('/upgrade/play', { ...bet, key }));
      pending.current = undefined;
      const g = next.last;
      if (!g || g.id !== key) throw new Error('stale');
      await queryClient.cancelQueries({ queryKey });
      // Ставка уходит сразу, а выигрыш — когда стрелка остановится.
      patchMe((m) => ({ ...m, coins: next.coins - (g.won && (!g.target || g.paidInStars) ? g.value : 0) }));
      if (alive.current) {
        setGame(g);
        // Жёлтая дуга стоит внизу по центру; стрелка встаёт ровно на выпавшее число.
        const stop = 180 + ((g.chance / 2 - g.roll) / UPGRADE_SCALE) * 360;
        const turns = reducedMotion ? 0 : isLite() ? 4 : 6;
        angle.current += turns * 360 + ((((stop - angle.current) % 360) + 360) % 360);
        setTurn(angle.current);
        await new Promise((r) => setTimeout(r, SPIN_MS + 150));
      }
      queryClient.setQueryData(queryKey, next);
      patchMe((m) => ({ ...m, coins: next.coins }));
      if (g.stakeGift || g.won) void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      if (!alive.current) return;
      setDone(true);
      if (g.won) haptic.success();
      else haptic.warning();
    } catch (err) {
      haptic.error();
      toast(errorText(err), 'error');
      void query.refetch();
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  const won = done && game?.won;
  const lost = done && game && !game.won;
  const giftGone = Boolean(done && game?.stakeGift);
  const prizeName = game && (game.target && !game.paidInStars ? game.target.name : `${fmt(game.value)} ★`);

  return (
    <div className="upg">
      {header}
      <div className="upg-line">
        <span>{s.enabled ? `Ставка от ${fmt(s.minBet)} до ${fmt(s.maxBet)} ★` : 'Игра временно выключена'}</span>
        <button type="button" aria-label="История" onClick={() => show('История')}><ClockCounterClockwise size={21} /></button>
        <button type="button" aria-label="Правила" onClick={() => show('Правила')}><Question size={21} /></button>
      </div>

      <div className="upg-layout">
        <div className="upg-dial wheel">
          <div className="wheel-rim" />
          <svg viewBox="0 0 372 372" className="absolute inset-0 h-full w-full" aria-hidden>
            <circle cx={186} cy={186} r={166} className="upg-face" />
            <circle cx={186} cy={186} r={147} className="upg-track" />
            <circle
              cx={186} cy={186} r={147} pathLength={UPGRADE_SCALE} transform={`rotate(${90 - (chance / UPGRADE_SCALE) * 180} 186 186)`}
              className={`upg-arc${lost ? ' off' : won ? ' win' : ''}`} strokeDasharray={`${chance} ${UPGRADE_SCALE}`}
            />
            {Array.from({ length: 40 }, (_, i) => <path key={i} d={i % 5 ? 'M186 65V70' : 'M186 65V75'} transform={`rotate(${i * 9} 186 186)`} className="upg-tick" />)}
          </svg>
          <div className="upg-hand" style={{ transform: `rotate(${turn}deg)`, transition: turn ? `transform ${SPIN_MS}ms cubic-bezier(.12,.72,.1,1)` : undefined }} aria-hidden>
            <svg viewBox="0 0 54 62"><path d="M27 4C22 15 6 23 6 38a21 19 0 0 0 42 0C48 23 32 15 27 4Z" fill="#fff" stroke="#1d2547" strokeOpacity={0.18} strokeWidth={9} /><path d="M27 4C22 15 6 23 6 38a21 19 0 0 0 42 0C48 23 32 15 27 4Z" fill="#ffd021" stroke="#fff" strokeWidth={5} strokeLinejoin="round" /><circle cx={27} cy={38} r={7.5} fill="#fff" /></svg>
          </div>
          <div className="upg-mid" role="status">
            <b>{chance ? pct(chance) : '—'}</b>
            <span>{won ? 'Есть!' : lost ? 'Мимо' : game ? 'Крутим…' : 'шанс'}</span>
          </div>
          <WheelDecor id={season} />
          {won && <GoldBurst play />}
        </div>

        <div className="upg-panel">
          <div className="upg-pair">
            <Tile label="Ставлю" gift={stakeGift} price={fmt(stake)} dim={!!lost} disabled={busy} onOpen={() => setSheet('stake')} onClear={item && !game ? () => edit(() => setItem('')) : undefined} />
            <ArrowRight className="upg-arrow" size={24} weight="bold" aria-hidden />
            <Tile label="Хочу" gift={target} price={fmt(value)} mult={shownMult} plus glow={!!won} dim={!!lost} disabled={busy} onOpen={() => setSheet('target')} onClear={target && !busy ? () => edit(() => setTarget('')) : undefined} />
          </div>

          <div className="upg-mult">
            <input
              type="range" min={0} max={1000} step={1} aria-label="Во сколько раз больше" aria-valuetext={multText(shownMult)} disabled={busy}
              value={toSlider(shownMult, range)} style={{ '--p': `${toSlider(shownMult, range) / 10}%` } as CSSProperties}
              onChange={(e) => pickMult(fromSlider(Number(e.target.value), range))}
            />
            <div className="upg-quick">
              {quickMults(s).map((m) => (
                <button key={m} type="button" disabled={busy || m > range.max || m < range.min} aria-pressed={!target && shownMult === m} onClick={() => { haptic.tick(); pickMult(m); }}>{multText(m)}</button>
              ))}
            </div>
          </div>

          {giftGone ? (
            <button type="button" className="btn btn-primary upg-go" onClick={() => { edit(() => undefined); setSheet('stake'); }}>{won ? `${prizeName} ваш · ещё раз` : 'Выбрать новую ставку'}</button>
          ) : (
            <button type="button" className="btn btn-primary upg-go" disabled={busy || !s.enabled || (!poor && Boolean(problem))} onClick={poor && !problem ? () => setTopup('balance') : () => void play()}>
              {busy ? 'Крутим…' : !s.enabled ? 'Игра временно выключена' : problem ?? (poor ? 'Не хватает звёзд, пополнить' : stakeGift ? `Поставить: ${stakeGift.name}` : `${done ? 'Ещё раз' : 'Поставить'} ${fmt(stake)} ★`)}
            </button>
          )}
          <p className="upg-note">
            {won ? `Вы выиграли: ${prizeName}${game.paidInStars ? '. Подарок закончился, выдали его цену звёздами' : game.target ? '. Подарок уже в инвентаре' : ''}` : lost ? `Не повезло: −${game.stakeGift?.name ?? `${fmt(game.stake)} ★`}` : s.byOdds ? 'На круге ваш шанс на эту цель' : 'Чем дороже цель, тем меньше шанс'}
          </p>
        </div>
      </div>

      <GlassSheet title="Что ставите" open={sheet === 'stake'} onClose={() => setSheet(null)}>
        <div className="upg-stars">
          <label><StarIcon size={24} /><input inputMode="numeric" aria-label="Ставка в звёздах" placeholder={`От ${s.minBet}`} value={amount} onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 7); edit(() => { setItem(''); setAmount(v); }); }} /></label>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { edit(() => setItem('')); setSheet(null); }}>Готово</button>
        </div>
        <div className="upg-quick upg-sums">
          {[...new Set([s.minBet, 25, 50, 100, Math.min(s.maxBet, coins)])].filter((n) => n >= s.minBet && n <= s.maxBet && (n <= coins || n === s.minBet)).sort((a, b) => a - b).map((n) => (
            <button key={n} type="button" aria-pressed={!item && Number(amount) === n} onClick={() => edit(() => { setItem(''); setAmount(String(n)); })}>{n === Math.min(s.maxBet, coins) ? 'Макс' : fmt(n)}</button>
          ))}
        </div>
        <h3 className="upg-h">Или подарок из инвентаря</h3>
        {items.length ? (
          <div className="gifts">
            {items.map((i) => (
              <GiftCard key={i.id} gift={{ id: i.id, slug: i.prize.slug, name: i.prize.name, imageUrl: i.prize.imageUrl, value: i.prize.coinValue }} active={itemId === i.id} onPick={() => { edit(() => setItem(i.id)); setSheet(null); }} />
            ))}
          </div>
        ) : (
          <p className="text-muted">Подарков от {fmt(s.minBet)} до {fmt(s.maxBet)} ★ пока нет</p>
        )}
      </GlassSheet>

      <GlassSheet title="Что хотите выиграть" open={sheet === 'target'} onClose={() => setSheet(null)}>
        <p className="upg-hint">Шанс посчитан для ставки {fmt(stake)} ★</p>
        <div className="gifts">
          {s.gifts.map((g) => {
            const c = upgradeChance(stake, g.value, s);
            return <GiftCard key={g.id} gift={g} active={targetId === g.id} tag={c ? pct(c) : g.value <= stake ? 'дешевле ставки' : 'увеличьте ставку'} disabled={!c} onPick={() => { edit(() => setTarget(g.id)); setSheet(null); }} />;
          })}
        </div>
        {!s.gifts.length && <p className="text-muted">Сейчас подарков нет, играйте на звёзды: выберите множитель ползунком</p>}
      </GlassSheet>

      <GlassModal className="road-modal" title={modal} open={!!modal} onClose={() => show('')}>
        {modal === 'Правила' && <Rules s={s} game={s.last} mult={shownMult} rtp={upgradeRtp(stake, value, s)} />}
        {modal === 'История' &&
          (s.history.length
            ? s.history.map((h) => (
                <div key={h.id} className="road-row">
                  <span>{h.stakeGift ?? `${fmt(h.stake)} ★`} → {h.target ?? `${fmt(h.value)} ★`}<small className="block text-muted">шанс {pct(h.chance)}</small></span>
                  <b className={h.won ? 'text-success' : 'text-danger'}>{h.won ? `+${fmt(h.value)} ★` : `−${fmt(h.stake)} ★`}</b>
                </div>
              ))
            : 'Пока пусто')}
      </GlassModal>
    </div>
  );
}

/** Квадрат ставки или цели: звёзды либо подарок. */
function Tile({ label, gift, price, mult, plus, glow, dim, disabled, onOpen, onClear }: { label: string; gift?: RoadGift; price: string; mult?: number; plus?: boolean; glow?: boolean; dim?: boolean; disabled: boolean; onOpen(): void; onClear?: () => void }) {
  let art: ReactNode = <StarIcon size={58} />;
  if (gift) art = <PrizeImage prize={giftPrize(gift)} size={82} />;
  else if (plus) art = <span className="upg-plus"><Plus size={30} weight="bold" aria-hidden /></span>;
  return (
    <div className={`upg-tile${glow ? ' glow' : ''}${dim ? ' dim' : ''}`}>
      <button type="button" className="gcard" style={gift ? backdropVars(gift.slug) : ({ '--x': 'var(--card)', '--z': 'var(--card2)' } as CSSProperties)} disabled={disabled} onClick={onOpen}>
        <small>{label}</small>
        <span className="upg-art">{art}</span>
        <span className="nm">{gift?.name ?? (plus ? 'Выбрать подарок' : 'Звёзды')}</span>
        <span className="price"><StarIcon size={16} />{price}{mult !== undefined && <em>{multText(mult)}</em>}</span>
      </button>
      {onClear && <button type="button" className="upg-x" aria-label={`Убрать ${gift?.name ?? ''}`} disabled={disabled} onClick={onClear}><X size={15} weight="bold" /></button>}
    </div>
  );
}

function GiftCard({ gift, tag, active, disabled, onPick }: { gift: RoadGift; tag?: string; active?: boolean; disabled?: boolean; onPick(): void }) {
  return (
    <button type="button" className="gcard upg-pick" style={backdropVars(gift.slug)} aria-pressed={active} disabled={disabled} onClick={() => { haptic.tick(); onPick(); }}>
      <PrizeImage prize={giftPrize(gift)} size={72} />
      <span className="nm">{gift.name}</span>
      <span className="price"><StarIcon size={15} />{fmt(gift.value)}</span>
      {tag && <span className="upg-tag">{tag}</span>}
    </button>
  );
}

function Rules({ s, game, mult, rtp }: { s: UpgradeState; game: UpgradeGame | null; mult: number; rtp: number }) {
  return (
    <>
      <p>Слева то, что вы ставите: звёзды или подарок из инвентаря. Справа цель: подарок из каталога или звёзды, тогда множитель выбирается ползунком.</p>
      <p>Стрелка остановилась на жёлтом — цель ваша. Мимо — ставка сгорает. Подарок попадает в инвентарь, звёзды на баланс.</p>
      <p>
        На круге показан настоящий шанс: по нему сервер и решает исход. {s.byOdds ? 'Для каждого множителя он свой.' : 'Он равен цене ставки, делённой на цену цели, минус доля сервиса.'}
        {rtp > 0 && ` Для выбранной цели ${multText(mult)} игрокам возвращается в среднем ${rtp.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}% ставок.`} Ставьте столько, сколько не жалко проиграть.
      </p>
      <p>Результат нельзя подменить: хеш ключа виден до игры, а сам ключ открывается после. Возьмите SHA-256 от строки «ключ:номер игры», первые 12 знаков переведите из шестнадцатеричного числа, разделите на 2⁴⁸ и умножьте на 10 000. Если вышло меньше шанса в сотых долях процента, это выигрыш.</p>
      <div className="mono">
        <div>Хеш следующей игры: {s.hash}</div>
        {game && (
          <>
            <div className="mt-2">Номер прошлой игры: {game.id}</div>
            <div>Хеш: {game.hash}</div>
            <div>Ключ: {game.seed}</div>
            <div>Выпало {game.roll}, для выигрыша нужно меньше {game.chance}</div>
          </>
        )}
      </div>
    </>
  );
}
