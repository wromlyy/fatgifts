import { useEffect, useState } from 'react';
import { ROAD_LEVELS, ROAD_LEVEL_IDS, roadLevelError, roadMaxHit, roadMults, roadPayout, roadRisk, type GameSettings, type RoadLevel } from '@fw/shared';
import { Btn, Card, Check, NumberInput } from '../ui';
import { put } from '../api';
import { useAct, useGet } from '../lib';

type Rules = GameSettings['road'];
const x = (mult: number) => `×${(mult / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${(n * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;

/** «Дорога»: шанс наезда по сложностям с живым расчётом множителей, комиссия и ставки. */
export function Road() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const [v, setV] = useState<Rules>();
  const { busy, run } = useAct();
  const saved = data?.road;
  useEffect(() => setV(saved), [saved]);
  if (!v || !saved) return <div className="skeleton" style={{ height: 300 }} />;

  const set = <K extends keyof Rules>(k: K, value: Rules[K]) => setV({ ...v, [k]: value });
  const errors = ROAD_LEVEL_IDS.map((id) => roadLevelError(id, v)).filter(Boolean);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);

  return (
    <div className="stack">
      <Card title="Шанс, что собьёт машина">
        <p className="muted">Чем выше шанс, тем больше множители: они пересчитываются сами. Игрок видит только множители. Начатые партии доигрываются по старым шансам.</p>
        <div className="grid-2">
          {ROAD_LEVEL_IDS.map((id) => <Level key={id} id={id} rules={v} onChange={(hit) => set(ROAD_LEVELS[id].hit, hit)} />)}
        </div>
      </Card>
      <Card title="Комиссия и ставки">
        <p className="muted">Ваш доход на дистанции задаёт комиссия, а не шанс наезда: при {v.feePercent}% игрокам в среднем возвращается {100 - v.feePercent}% ставок на любой сложности.</p>
        <div className="row">
          <Check label="Игра включена" checked={v.enabled} onChange={(on) => set('enabled', on)} />
          <Check label="Выдавать выигрыш подарками (остаток — звёздами)" checked={v.giftPrizes} onChange={(on) => set('giftPrizes', on)} />
        </div>
        <div className="grid-2">
          <NumberInput label="Комиссия, % (до 50)" value={v.feePercent} min={0} step={0.5} onChange={(n) => set('feePercent', n ?? 0)} />
          <NumberInput label="Минимальная ставка, звёзд" value={v.minBet} min={1} onChange={(n) => set('minBet', n ?? 0)} />
          <NumberInput label="Максимальная ставка, звёзд" value={v.maxBet} min={1} onChange={(n) => set('maxBet', n ?? 0)} />
        </div>
      </Card>
      {dirty && (
        <Card>
          {errors.map((e) => <p key={e} className="bad">{e}</p>)}
          <div className="row end">
            <Btn onClick={() => setV(saved)}>Отменить</Btn>
            <Btn variant="gold" disabled={busy || errors.length > 0} onClick={() => run(() => put('/admin/settings/road', v), 'Настройки «Дороги» сохранены', ['/admin/settings'])}>Сохранить</Btn>
          </div>
        </Card>
      )}
    </div>
  );
}

function Level({ id, rules, onChange }: { id: RoadLevel; rules: Rules; onChange(hit: number): void }) {
  const { title, lanes, hit } = ROAD_LEVELS[id];
  const chance = rules[hit];
  const ok = !roadLevelError(id, rules);
  const mults = ok ? roadMults(id, chance, rules.feePercent) : [];
  let survive = 1;
  return (
    <div>
      <NumberInput label={`${title}: шанс наезда на прыжке, %`} value={chance} min={rules.feePercent} step={1} onChange={(n) => onChange(n ?? 0)} hint={`От ${rules.feePercent} до ${roadMaxHit(id)}. Это для первой полосы, дальше понемногу растёт`} />
      {ok && (
        <>
          <p className="muted">До {x(mults[lanes - 1])}, с максимальной ставки — {roadPayout(rules.maxBet, mults[lanes - 1]).toLocaleString('ru-RU')} ★</p>
          <details>
            <summary>По полосам</summary>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Полоса</th><th>Собьёт</th><th>Дойдут сюда</th><th>Множитель</th></tr></thead>
                <tbody>
                  {mults.map((m, i) => {
                    const risk = roadRisk(chance, i + 1);
                    survive *= 1 - risk;
                    return <tr key={i}><td>{i + 1}</td><td>{pct(risk)}</td><td>{pct(survive)}</td><td>{x(m)}</td></tr>;
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
