import { useEffect, useState } from 'react';
import { MINES_CELLS, MINES_MAX, minesMult, minesRtp, minesRulesError, minesSurvive, type GameSettings } from '@fw/shared';
import { Btn, Card, Check, NumberInput } from '../ui';
import { post, put } from '../api';
import { useAct, useGet } from '../lib';

type Rules = GameSettings['mines'];
type Sim = { count: number; amount: number; mines: number; rows: { opened: number; payout: number; won: number }[] };
const fmt = (n: number) => n.toLocaleString('ru-RU');
const one = (n: number) => `${n.toLocaleString('ru-RU', { maximumFractionDigits: n < 0.1 ? 4 : n < 1 ? 2 : 1 })}%`;
const mul = (m: number) => `×${(m / 100).toLocaleString('ru-RU', { maximumFractionDigits: m < 10_000 ? 2 : 0 })}`;
const orNull = (n: number) => (Number.isNaN(n) ? null : n);
const all = Array.from({ length: MINES_MAX }, (_, i) => i + 1);

/** «Мины»: ставки, сколько мин можно выбрать, RTP общий и по числу мин, проверка. */
export function Mines() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const [v, setV] = useState<Rules>();
  const [look, setLook] = useState<number | null>(3);
  const { busy, run } = useAct();
  const saved = data?.mines;
  useEffect(() => setV(saved), [saved]);
  if (!v || !saved) return <div className="skeleton" style={{ height: 300 }} />;

  const set = <K extends keyof Rules>(k: K, value: Rules[K]) => setV({ ...v, [k]: value });
  // Пустое поле остаётся пустым (NaN), сохранить его не даст проверка.
  const num = (k: 'minBet' | 'maxBet' | 'maxWin' | 'minMines' | 'maxMines' | 'rtp', label: string, hint?: string, step?: number) => (
    <NumberInput label={label} value={orNull(v[k])} min={1} step={step} hint={hint} onChange={(n) => set(k, n ?? NaN)} />
  );
  const setRtp = (mines: number, text: string) => {
    const rest = v.rtps.filter((x) => x.mines !== mines);
    set('rtps', text === '' ? rest : [...rest, { mines, rtp: Number(text) }].sort((a, b) => a.mines - b.mines));
  };
  const error = minesRulesError(v);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const risky = !error && all.filter((m) => minesRtp(m, v) > 100);
  const m = look && Number.isInteger(look) && look >= 1 && look <= MINES_MAX ? look : 3;
  const rtp = minesRtp(m, v);
  const steps = Array.from({ length: Math.min(12, MINES_CELLS - m) }, (_, i) => i + 1);

  return (
    <div className="stack">
      <Card title="Ставки">
        <Check label="Игра включена" checked={v.enabled} onChange={(on) => set('enabled', on)} />
        <div className="grid-2">
          {num('minBet', 'Минимальная ставка, звёзд')}
          {num('maxBet', 'Максимальная ставка, звёзд', 'Для ставки подарком считается его цена')}
          {num('maxWin', 'Самый большой выигрыш, звёзд', 'На этой сумме партия заканчивается сама')}
          {num('minMines', 'Мин на поле, от')}
          {num('maxMines', 'Мин на поле, до', `Не больше ${MINES_MAX}`)}
        </div>
      </Card>

      <Card title="Шансы и RTP">
        <p className="muted">RTP — сколько процентов от всех ставок в среднем возвращается игрокам. Остальное ваше. Чем ниже RTP, тем меньше множители. Игроки цифру RTP не видят. Шанс самой мины не меняется: 3 мины на 25 клеток это всегда 3 из 25, поле честное.</p>
        <div className="grid-2">{num('rtp', 'Показываемый RTP, %', Number.isNaN(v.rtp) ? undefined : v.rtp <= 100 ? `Игроки видят эти множители. Вам остаётся ${one(100 - v.rtp)}` : 'Больше 100%', 0.5)}</div>
        <div className="grid-2"><NumberInput label="Реальный RTP, %" value={v.realRtp == null || Number.isNaN(v.realRtp) ? null : v.realRtp} min={5} step={0.5} hint="По этому RTP реально считаются выплаты. Если пусто — как показываемый" onChange={(n) => set('realRtp', n ?? undefined)} /></div>
        <p><b>Свой RTP на число мин</b></p>
        <p className="muted">Пустое поле берёт общий RTP. Пример: на 3 мины 95%, чтобы заходили новички, на 24 мины 70%.</p>
        <div className="mines-rtps">
          {all.map((n) => {
            const own = v.rtps.find((x) => x.mines === n);
            return (
              <label key={n}>
                Мин: {n}
                <input type="number" inputMode="decimal" min={5} step="any" placeholder={Number.isNaN(v.rtp) ? '' : String(v.rtp)} aria-label={`RTP, мин: ${n}`} value={own ? own.rtp : ''} onChange={(e) => setRtp(n, e.target.value)} />
                <small className="muted">{error ? ' ' : `первая ${mul(minesMult(n, 1, minesRtp(n, v)))}`}</small>
              </label>
            );
          })}
        </div>
        {v.rtps.length > 0 && <Btn onClick={() => set('rtps', [])}>Очистить, везде общий RTP</Btn>}
        {risky && risky.length > 0 && <p className="bad">RTP выше 100% на минах: {risky.join(', ')}. Там вы в среднем в минусе.</p>}
        {!error && (
          <>
            <div className="grid-2" style={{ marginTop: 16 }}><NumberInput label="Показать множители для числа мин" value={look} min={1} onChange={setLook} /></div>
            <div className="upg-sim">
              {steps.map((k) => (
                <div key={k}><b>{mul(minesMult(m, k, rtp))}</b><span>Открыто кепок: {k}. Доходит {one(minesSurvive(m, k) * 100)} партий{minesMult(m, k, rtp) <= 100 && <small className="muted">Забрать ещё нельзя: выигрыш не больше ставки</small>}</span></div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Simulation rules={v} error={error} />

      {(dirty || error) && (
        <Card>
          {error && <p className="bad">{error}</p>}
          {dirty && (
            <div className="row end">
              <Btn onClick={() => setV(saved)}>Отменить</Btn>
              <Btn variant="gold" disabled={busy || !!error} onClick={() => run(() => put('/admin/settings/mines', v), 'Настройки «Мин» сохранены', ['/admin/settings'])}>Сохранить</Btn>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

/** Прогон партий по правилам из формы: балансы не меняются. */
function Simulation({ rules, error }: { rules: Rules; error: string | null }) {
  const [amount, setAmount] = useState<number | null>(rules.minBet);
  const [count, setCount] = useState<number | null>(1000);
  const [mines, setMines] = useState<number | null>(3);
  const [result, setResult] = useState<Sim & { key: string }>();
  const { busy, run } = useAct();
  const key = JSON.stringify([rules, amount, count, mines]);
  const whole = (n: number | null, min: number, max: number) => n !== null && Number.isInteger(n) && n >= min && n <= max;
  const bad = error
    ?? (!whole(amount, rules.minBet, rules.maxBet) ? `Ставка: целое число от ${fmt(rules.minBet)} до ${fmt(rules.maxBet)}\u00a0★`
      : !whole(count, 1, 100_000) ? 'Партий за проверку: от 1 до 100 000'
        : !whole(mines, 1, MINES_MAX) ? `Мин: от 1 до ${MINES_MAX}` : null);
  const go = async () => {
    const data = await run(() => post<Sim>('/admin/mines/simulate', { rules, mines, amount, count }));
    if (data) setResult({ ...data, key });
  };
  const bet = result ? result.amount * result.count : 0;
  return (
    <Card title="Проверить шансы">
      <p className="muted">Разыгрывает партии на настоящих полях по настройкам выше, даже если вы их ещё не сохранили. Каждая строка отвечает на вопрос: что будет, если все игроки забирают после этой кепки. Балансы не меняются.</p>
      <div className="grid-2">
        <NumberInput label="Сколько партий" value={count} min={1} onChange={setCount} />
        <NumberInput label="Мин на поле" value={mines} min={1} onChange={setMines} />
        <NumberInput label="Размер ставки, звёзд" value={amount} min={1} onChange={setAmount} />
      </div>
      <div className="row">
        {[1000, 10_000, 100_000].map((n) => <Btn key={n} aria-pressed={count === n} onClick={() => setCount(n)}>{fmt(n)}</Btn>)}
        <Btn variant="gold" disabled={busy || !!bad} onClick={() => void go()}>{busy ? 'Считаем…' : 'Проверить'}</Btn>
      </div>
      {bad && <p className="bad">{bad}</p>}
      {result && (
        <>
          {result.key !== key && <p className="muted">Вы поменяли настройки. Ниже прошлый результат, нажмите «Проверить» ещё раз.</p>}
          <p><b>Мин: {result.mines}, партий: {fmt(result.count)}, поставили {fmt(bet)}{'\u00a0'}★</b></p>
          <div className="upg-sim" role="status">
            {result.rows.map((r) => {
              const back = r.payout * r.won;
              const chance = minesSurvive(result.mines, r.opened);
              return (
                <div key={r.opened}>
                  <b>×{fmt(Math.round((r.payout / result.amount) * 100) / 100)}</b>
                  <span>
                    Кепок: {r.opened}. Выиграли {fmt(r.won)} из {fmt(result.count)} ({one((r.won / result.count) * 100)})
                    <small className="muted">По расчёту {one(chance * 100)}</small>
                    <small className={back > bet ? 'bad' : 'ok'}>Выдали {fmt(back)}{'\u00a0'}★, вам {fmt(bet - back)}{'\u00a0'}★. RTP вышел {one((back / bet) * 100)}, по расчёту {one(((chance * r.payout) / result.amount) * 100)}</small>
                  </span>
                </div>
              );
            })}
          </div>
          <p className="muted">Результат каждый раз немного другой, это нормально. На маленькой ставке RTP чуть ниже настройки: выигрыш округляется до целых звёзд.</p>
        </>
      )}
    </Card>
  );
}
