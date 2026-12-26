import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, ROAD_LEVELS, ROAD_LEVEL_IDS, roadPayout, roadReturns, roadTable, roadTableError, type GameSettings, type RoadLevel, type RoadTable } from '@fw/shared';
import { Btn, Card, Check, NumberInput } from '../ui';
import { put } from '../api';
import { useAct, useGet } from '../lib';
import { ResetChances } from './reset';

type Rules = GameSettings['road'];
const pct = (n: number) => `${(n * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;

/** «Дорога»: шанс наезда и множитель каждой полосы, ставки и выдача подарками. */
export function Road() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const [v, setV] = useState<Rules>();
  const [level, setLevel] = useState<RoadLevel>('EASY');
  const { busy, run } = useAct();
  const saved = data?.road;
  useEffect(() => setV(saved), [saved]);
  if (!v || !saved) return <div className="skeleton" style={{ height: 300 }} />;

  const set = <K extends keyof Rules>(k: K, value: Rules[K]) => setV({ ...v, [k]: value });
  const errors = ROAD_LEVEL_IDS.map((id) => roadTableError(id, v.levels[id], v.maxBet)).filter(Boolean);
  const losing = ROAD_LEVEL_IDS.filter((id) => Math.max(...roadReturns(v.levels[id])) > 1);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);

  return (
    <div className="stack">
      <Card title="Шансы и иксы">
        <div className="row" role="group" aria-label="Сложность">
          {ROAD_LEVEL_IDS.map((id) => <Btn key={id} variant={id === level ? 'gold' : 'glass'} aria-pressed={id === level} onClick={() => setLevel(id)}>{ROAD_LEVELS[id].title}</Btn>)}
        </div>
        <Level key={level} id={level} table={v.levels[level]} maxBet={v.maxBet} onChange={(t) => set('levels', { ...v.levels, [level]: t })} />
      </Card>
      <Card title="Ставки и выигрыш">
        <div className="row">
          <Check label="Игра включена" checked={v.enabled} onChange={(on) => set('enabled', on)} />
          <Check label="Выдавать выигрыш подарками (остаток — звёздами)" checked={v.giftPrizes} onChange={(on) => set('giftPrizes', on)} />
        </div>
        <div className="grid-2">
          <NumberInput label="Минимальная ставка, звёзд" value={v.minBet} min={1} onChange={(n) => set('minBet', n ?? 0)} />
          <NumberInput label="Максимальная ставка, звёзд" value={v.maxBet} min={1} onChange={(n) => set('maxBet', n ?? 0)} />
        </div>
      </Card>
      {(dirty || losing.length > 0) && (
        <Card>
          {errors.map((e) => <p key={e} className="bad">{e}</p>)}
          {!errors.length && losing.length > 0 && <p className="bad">{losing.map((id) => ROAD_LEVELS[id].title).join(', ')}: игрокам возвращается больше, чем они ставят. На этих настройках вы в минусе.</p>}
          {dirty && (
            <div className="row end">
              <Btn onClick={() => setV(saved)}>Отменить</Btn>
              <Btn variant="gold" disabled={busy || errors.length > 0} onClick={() => run(() => put('/admin/settings/road', v), 'Настройки «Дороги» сохранены', ['/admin/settings'])}>Сохранить</Btn>
            </div>
          )}
        </Card>
      )}
      <ResetChances>
        <Btn variant="danger" disabled={busy} onClick={() => run(() => put('/admin/settings/road', { levels: DEFAULT_SETTINGS.road.levels }, { confirm: 'Вернуть исходные шансы и иксы «Дороги» на всех сложностях? Ваши цифры в этих таблицах пропадут.' }), 'Шансы «Дороги» сброшены', ['/admin/settings'])}>Сбросить только «Дорогу»</Btn>
      </ResetChances>
    </div>
  );
}

function Level({ id, table, maxBet, onChange }: { id: RoadLevel; table: RoadTable; maxBet: number; onChange(t: RoadTable): void }) {
  const { title, lanes } = ROAD_LEVELS[id];
  const [hit, setHit] = useState<number | null>(table.hits[0]);
  const [fee, setFee] = useState<number | null>(60);
  const returns = roadReturns(table);
  const change = (key: keyof RoadTable, i: number, raw: string) => {
    // Пустое поле остаётся пустым (NaN), сохранить его не даст проверка.
    const n = raw === '' ? NaN : Number(raw);
    onChange({ ...table, [key]: table[key].map((old, k) => (k === i ? (key === 'mults' ? Math.round(n * 100) : n) : old)) });
  };
  const cell = (key: keyof RoadTable, i: number) => {
    const n = key === 'mults' ? table.mults[i] / 100 : table.hits[i];
    return (
      <input type="number" inputMode="decimal" step="any" min={key === 'mults' ? 1 : 0} style={{ width: 96 }} value={Number.isNaN(n) || n === null ? '' : n}
        aria-label={`${title}, полоса ${i + 1}: ${key === 'mults' ? 'множитель' : 'шанс наезда, %'}`} onChange={(e) => change(key, i, e.target.value)} />
    );
  };
  let survive = 1;
  return (
    <>
      <p className="muted">Меняйте любую клетку. «Возврат» — сколько в среднем получает игрок, если всегда забирает на этой полосе: 90% значит, что 10% ставок ваши, больше 100% — вы в минусе. Игрок видит только иксы.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Полоса</th><th>Собьёт, %</th><th>Икс</th><th>Дойдут сюда</th><th>Возврат</th></tr></thead>
          <tbody>
            {Array.from({ length: lanes }, (_, i) => {
              survive *= 1 - table.hits[i] / 100;
              return (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{cell('hits', i)}</td>
                  <td>{cell('mults', i)}</td>
                  <td>{Number.isNaN(survive) ? '—' : pct(survive)}</td>
                  <td className={returns[i] > 1 ? 'bad' : 'ok'}>{Number.isNaN(returns[i]) ? '—' : pct(returns[i])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">Самый большой выигрыш с максимальной ставки: {(roadPayout(maxBet, table.mults[lanes - 1]) || 0).toLocaleString('ru-RU')} ★</p>
      <details>
        <summary>Заполнить таблицу автоматически</summary>
        <div className="grid-2">
          <NumberInput label="Собьёт на первой полосе, %" value={hit} min={0} onChange={setHit} hint="Дальше шанс понемногу растёт" />
          <NumberInput label="Ваша доля, %" value={fee} min={0} onChange={setFee} hint="До ×2 доля растёт постепенно, дальше одинакова на всех полосах" />
        </div>
        <Btn disabled={hit === null || fee === null || hit < 0 || hit > 60 || fee < 0 || fee > 90} onClick={() => onChange(roadTable(id, hit!, fee!))}>Заполнить «{title}»</Btn>
      </details>
    </>
  );
}
