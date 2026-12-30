import { useEffect, useState } from 'react';
import { UPGRADE_SCALE, upgradeChance, upgradeRulesError, upgradeValue, type GameSettings } from '@fw/shared';
import { Btn, Card, Check, Input, NumberInput, Switch } from '../ui';
import { post, put } from '../api';
import { useAct, useGet } from '../lib';

type Rules = GameSettings['upgrade'];
type Prize = { id: string; name: string; imageUrl: string; type: string; coinValue: number; stock: number | null; enabled: boolean };
const fmt = (n: number) => n.toLocaleString('ru-RU');
const pct = (chance: number) => `${((chance / UPGRADE_SCALE) * 100).toLocaleString('ru-RU', { maximumFractionDigits: chance < 100 ? 4 : 2 })}%`;
const odds = (n: number) => (Number.isFinite(n) ? `1 из ${n.toLocaleString('ru-RU', { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 })}` : 'ни одной');
const one = (n: number) => `${n.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;
const mul = (m: number) => `×${fmt(m / 100)}`;
/** Множители для таблицы и проверки, когда своей таблицы нет. */
const COMMON = [150, 200, 300, 500, 1000, 2500, 5000];
type SimRow = { stake: number; value: number; chance: number; won: number; problem?: string };

/** «Апгрейд»: подарки, которые можно выиграть, ставки, доля сервиса и границы шанса. */
export function Upgrade() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const { data: prizes, isError } = useGet<Prize[]>('/admin/prizes');
  const [v, setV] = useState<Rules>();
  const [find, setFind] = useState('');
  const [fill, setFill] = useState<number | null>(90);
  const { busy, run } = useAct();
  const saved = data?.upgrade;
  useEffect(() => setV(saved), [saved]);
  if (!v || !saved) return <div className="skeleton" style={{ height: 300 }} />;

  const set = <K extends keyof Rules>(k: K, value: Rules[K]) => setV({ ...v, [k]: value });
  // Пустое поле остаётся пустым (NaN), сохранить его не даст проверка.
  const num = (k: 'minBet' | 'maxBet' | 'maxWin' | 'feePercent' | 'minChance' | 'maxChance', label: string, hint?: string, step?: number) => (
    <NumberInput label={label} value={Number.isNaN(v[k]) ? null : v[k]} min={0} step={step} hint={hint} onChange={(n) => set(k, n ?? NaN)} />
  );
  const error = upgradeRulesError(v);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const gifts = (prizes ?? []).filter((p) => ['REAL', 'VIRTUAL'].includes(p.type)).sort((a, b) => a.coinValue - b.coinValue);
  const shown = gifts.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase()));
  const toggle = (id: string, on: boolean) => set('off', on ? v.off.filter((x) => x !== id) : [...v.off, id]);
  const byRtp = (rtp: number) => [200, 300, 500, 1000, 2500].map((mult) => ({ mult, oneIn: Math.max(1, Math.round((mult / rtp) * 100) / 100) }));
  const setOdds = (i: number, patch: Partial<Rules['odds'][number]>) => set('odds', v.odds.map((o, k) => (k === i ? { ...o, ...patch } : o)));
  const sorted = [...v.odds].sort((a, b) => a.mult - b.mult);
  const odd = sorted.find((o, i) => i > 0 && o.oneIn < sorted[i - 1].oneIn);
  const save = () => {
    const next = { ...v, odds: sorted };
    return run(() => put('/admin/settings/upgrade', next), 'Настройки «Апгрейда» сохранены', ['/admin/settings']);
  };

  return (
    <div className="stack">
      <Card title="Подарки в игре" actions={<a className="btn btn-glass" href="#/prizes">Добавить в каталог</a>}>
        <p className="muted">Подарки и цены берутся из раздела «Призы». Новый подарок появляется здесь сам. Выключенный нельзя выбрать целью, но поставить его из инвентаря можно.</p>
        {isError && <p className="bad">Список не загрузился. Для него нужно право «Призы».</p>}
        {gifts.length > 6 && <Input label="Найти подарок" value={find} onChange={(e) => setFind(e.target.value)} />}
        {gifts.length > 0 && (
          <div className="row">
            <Btn onClick={() => set('off', v.off.filter((id) => !shown.some((p) => p.id === id)))}>Включить все</Btn>
            <Btn onClick={() => set('off', [...new Set([...v.off, ...shown.map((p) => p.id)])])}>Убрать все</Btn>
          </div>
        )}
        <div className="upg-gifts">
          {shown.map((p) => {
            const blocked = !p.enabled ? 'выключен в «Призах»' : p.coinValue <= 0 ? 'нет цены' : p.stock === 0 ? 'закончился' : p.coinValue > v.maxWin ? 'дороже самого большого выигрыша' : null;
            const on = !v.off.includes(p.id);
            return (
              <div key={p.id} className={on && !blocked ? '' : 'off'}>
                <img src={p.imageUrl} alt="" width={40} height={40} loading="lazy" />
                <span><b>{p.name}</b><small className={blocked ? 'bad' : 'muted'}>{blocked ?? `${fmt(p.coinValue)} ★${p.stock === null ? '' : `, осталось ${fmt(p.stock)}`}`}</small></span>
                <Switch label={`${p.name} в игре`} checked={on} onChange={(x) => toggle(p.id, x)} />
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Ставки">
        <Check label="Игра включена" checked={v.enabled} onChange={(on) => set('enabled', on)} />
        <div className="grid-2">
          {num('minBet', 'Минимальная ставка, звёзд')}
          {num('maxBet', 'Максимальная ставка, звёзд', 'Для ставки подарком считается его цена')}
          {num('maxWin', 'Самый большой выигрыш, звёзд', 'Дороже этого цель не выбрать')}
        </div>
      </Card>

      <Card title="Шансы и RTP">
        <p className="muted">RTP — сколько процентов от всех ставок в среднем возвращается игрокам. Остальное ваше. Игрок видит на круге ровно тот шанс, который получается здесь.</p>
        <div className="row upg-mode">
          <Btn variant={v.byOdds ? 'glass' : 'gold'} aria-pressed={!v.byOdds} onClick={() => set('byOdds', false)}>Общий RTP</Btn>
          <Btn variant={v.byOdds ? 'gold' : 'glass'} aria-pressed={v.byOdds} onClick={() => setV({ ...v, byOdds: true, odds: v.odds.length ? v.odds : byRtp(Math.max(1, 100 - (v.feePercent || 0))) })}>Свой шанс на каждый ×</Btn>
        </div>
        {v.byOdds ? (
          <>
            <div className="upg-odds">
              {v.odds.map((o, i) => {
                const rtp = o.mult / o.oneIn;
                return (
                  <div key={i}>
                    <label>×<input type="number" inputMode="decimal" min={1.01} step={0.01} aria-label={`Множитель, строка ${i + 1}`} value={Number.isNaN(o.mult) ? '' : o.mult / 100} onChange={(e) => setOdds(i, { mult: e.target.value === '' ? NaN : Math.round(Number(e.target.value) * 100) })} /></label>
                    <label>1 из<input type="number" inputMode="decimal" min={1} step="any" aria-label={`Выигрывает одна из, строка ${i + 1}`} value={Number.isNaN(o.oneIn) ? '' : o.oneIn} onChange={(e) => setOdds(i, { oneIn: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>
                    <span>{rtp > 0 && Number.isFinite(rtp) && <>шанс {pct(UPGRADE_SCALE / o.oneIn)}<small className={rtp > 100 ? 'bad' : 'muted'}>RTP {one(rtp)}{rtp > 100 ? ', вы в минусе' : ''}</small></>}</span>
                    <Btn variant="ghost" aria-label={`Удалить ${mul(o.mult)}`} onClick={() => set('odds', v.odds.filter((_, k) => k !== i))}>✕</Btn>
                  </div>
                );
              })}
            </div>
            {odd && <p className="bad">На {mul(odd.mult)} выиграть легче, чем на множитель поменьше. Игроки это увидят и будут ставить туда. Если так и задумано, можно сохранять.</p>}
            <div className="row">
              <Btn onClick={() => set('odds', [...v.odds, { mult: NaN, oneIn: NaN }])}>Добавить множитель</Btn>
            </div>
            <div className="row upg-fill">
              <NumberInput label="Пересчитать таблицу под RTP, %" value={fill} min={1} onChange={setFill} />
              <Btn disabled={!fill || fill <= 0} onClick={() => fill && set('odds', (v.odds.some((o) => o.mult > 100) ? v.odds.filter((o) => o.mult > 100) : byRtp(fill)).map(({ mult }) => ({ mult, oneIn: Math.max(1, Math.round((mult / fill) * 100) / 100) })))}>Пересчитать</Btn>
            </div>
            <p className="muted">Между строками шанс меняется плавно: если ×5 это 1 из 50, а ×10 это 1 из 100, то ×7 выйдет 1 из 70. Подарки считаются так же, по цене относительно ставки. Дешевле первой строки и дороже последней сохраняется их RTP.</p>
          </>
        ) : (
          <>
            <div className="grid-2">
              <NumberInput label="Показываемый RTP, %" value={Number.isNaN(v.feePercent) ? null : Math.round((100 - v.feePercent) * 100) / 100} min={1} step={0.5} hint={Number.isNaN(v.feePercent) ? undefined : `Игроки видят этот шанс. Вам остаётся ${one(v.feePercent)}`} onChange={(n) => set('feePercent', n === null ? NaN : Math.round((100 - n) * 100) / 100)} />
              <NumberInput label="Реальный RTP, %" value={v.realFeePercent == null || Number.isNaN(v.realFeePercent) ? null : Math.round((100 - v.realFeePercent) * 100) / 100} min={1} step={0.5} hint="По этому шансу реально выигрывает на сервере. Если пусто — как показываемый" onChange={(n) => set('realFeePercent', n === null ? undefined : Math.round((100 - n) * 100) / 100)} />
              {num('maxChance', 'Самый высокий шанс, %', undefined, 1)}
              {num('minChance', 'Самый низкий шанс, %', 'Цели с меньшим шансом недоступны', 0.1)}
            </div>
            {!error && (
              <div className="upg-sim">
                {COMMON.map((m) => {
                  const c = upgradeChance(100, m, { ...v, maxWin: Infinity });
                  return <div key={m}><b>{mul(m)}</b><span>{c ? `${odds(UPGRADE_SCALE / c)}, шанс ${pct(c)}` : 'недоступен: шанс ниже самого низкого'}</span></div>;
                })}
              </div>
            )}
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
              <Btn variant="gold" disabled={busy || !!error} onClick={() => void save()}>Сохранить</Btn>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

/** Прогон ставок по правилам из формы (сохранять их не нужно): ни баланс, ни подарки не меняются. */
function Simulation({ rules, error }: { rules: Rules; error: string | null }) {
  const [stake, setStake] = useState<number | null>(rules.minBet);
  const [count, setCount] = useState<number | null>(1000);
  const [mult, setMult] = useState<number | null>(null);
  const [result, setResult] = useState<{ key: string; count: number; rows: SimRow[] }>();
  const { busy, run } = useAct();
  const mults = mult ? [Math.round(mult * 100)] : rules.byOdds ? [...new Set(rules.odds.map((o) => o.mult))].sort((a, b) => a - b) : COMMON;
  const { off: _, ...limits } = rules;
  const key = JSON.stringify([limits, stake, count, mult]);
  const bad = error ?? (!stake || stake < rules.minBet || stake > rules.maxBet || !Number.isInteger(stake) ? `Ставка: целое число от ${fmt(rules.minBet)} до ${fmt(rules.maxBet)} ★` : !count || !Number.isInteger(count) || count < 1 || count > 100_000 ? 'Ставок за проверку: от 1 до 100 000' : null);
  const go = async () => {
    const data = await run(() => post<{ count: number; rows: SimRow[] }>('/admin/upgrade/simulate', { rules: { ...rules, off: [] }, stake, count, values: mults.map((m) => Math.max(1, upgradeValue(stake!, m))) }));
    if (data) setResult({ ...data, key });
  };
  const rows = result?.rows.filter((r) => !r.problem) ?? [];
  const sum = (f: (r: SimRow) => number) => rows.reduce((a, r) => a + f(r), 0);
  const bets = result ? sum((r) => r.stake * result.count) : 0;
  const paid = sum((r) => r.value * r.won);
  return (
    <Card title="Проверить шансы">
      <p className="muted">Прокручивает ставки тем же кодом, что и настоящая игра. Берёт шансы из формы выше, даже если вы их ещё не сохранили. Балансы и подарки не меняются.</p>
      <div className="grid-2">
        <NumberInput label="Сколько ставок" value={count} min={1} onChange={setCount} />
        <NumberInput label="Размер ставки, звёзд" value={stake} min={1} onChange={setStake} />
        <NumberInput label="Множитель" value={mult} min={1.01} step={0.01} hint="Пусто — проверить все" onChange={setMult} />
      </div>
      <div className="row">
        {[1000, 10_000, 100_000].map((n) => <Btn key={n} aria-pressed={count === n} onClick={() => setCount(n)}>{fmt(n)}</Btn>)}
        <Btn variant="gold" disabled={busy || !!bad} onClick={() => void go()}>{busy ? 'Считаем…' : 'Проверить'}</Btn>
      </div>
      {bad && <p className="bad">{bad}</p>}
      {result && (
        <>
          {result.key !== key && <p className="muted">Вы поменяли настройки. Ниже прошлый результат, нажмите «Проверить» ещё раз.</p>}
          <div className="upg-sim" role="status">
            {result.rows.map((r) => {
              const bet = r.stake * result.count;
              const back = r.value * r.won;
              return (
                <div key={r.value}>
                  <b>×{fmt(Math.round((r.value / r.stake) * 100) / 100)}</b>
                  {r.problem ? <span className="bad">{r.problem}</span> : (
                    <span>
                      Выиграли {fmt(r.won)} из {fmt(result.count)}: {odds(result.count / r.won)}
                      <small className="muted">По настройкам {odds(UPGRADE_SCALE / r.chance)}, шанс {pct(r.chance)}</small>
                      <small className="muted">Поставили {fmt(bet)} ★, выдали {fmt(back)} ★</small>
                      <small className={back > bet ? 'bad' : 'ok'}>Вам {fmt(bet - back)} ★. RTP вышел {one((back / bet) * 100)}, по настройкам {one((r.chance * r.value) / r.stake / 100)}</small>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {rows.length > 1 && <p><b>Всего:</b> поставили {fmt(bets)} ★, выдали {fmt(paid)} ★, вам {fmt(bets - paid)} ★, RTP {one((paid / bets) * 100)}</p>}
          <p className="muted">Результат каждый раз немного другой, это нормально. Чем больше ставок, тем ближе к настройкам.</p>
        </>
      )}
    </Card>
  );
}
