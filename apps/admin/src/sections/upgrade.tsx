import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, UPGRADE_SCALE, upgradeChance, upgradeRulesError, type GameSettings } from '@fw/shared';
import { Btn, Card, Check, Input, NumberInput, Switch } from '../ui';
import { put } from '../api';
import { useAct, useGet } from '../lib';

type Rules = GameSettings['upgrade'];
type Prize = { id: string; name: string; imageUrl: string; type: string; coinValue: number; stock: number | null; enabled: boolean };
const fmt = (n: number) => n.toLocaleString('ru-RU');
const pct = (chance: number) => (chance ? `${fmt((chance / UPGRADE_SCALE) * 100)}%` : 'нельзя');

/** «Апгрейд»: подарки, которые можно выиграть, ставки, доля сервиса и границы шанса. */
export function Upgrade() {
  const { data } = useGet<GameSettings>('/admin/settings');
  const { data: prizes, isError } = useGet<Prize[]>('/admin/prizes');
  const [v, setV] = useState<Rules>();
  const [find, setFind] = useState('');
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
  const bet = 100;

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

      <Card title="Шансы">
        <p className="muted">Шанс = ставка ÷ цена цели, минус ваша доля. Игрок видит на круге ровно этот шанс.</p>
        <div className="grid-2">
          {num('feePercent', 'Ваша доля, %', 'Столько в среднем остаётся вам с каждой ставки. Чем больше, тем ниже шансы', 0.5)}
          {num('maxChance', 'Самый высокий шанс, %', undefined, 1)}
          {num('minChance', 'Самый низкий шанс, %', 'Цели с меньшим шансом недоступны', 0.1)}
        </div>
        {!error && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Цель</th><th>×1,5</th><th>×2</th><th>×3</th><th>×5</th><th>×10</th><th>×50</th></tr></thead>
              <tbody><tr><td>Шанс</td>{[1.5, 2, 3, 5, 10, 50].map((m) => <td key={m}>{pct(upgradeChance(bet, bet * m, { ...v, maxWin: Infinity }))}</td>)}</tr></tbody>
            </table>
          </div>
        )}
        <Btn variant="ghost" onClick={() => { const { feePercent, minChance, maxChance } = DEFAULT_SETTINGS.upgrade; setV({ ...v, feePercent, minChance, maxChance }); }}>Вернуть исходные шансы</Btn>
      </Card>

      {(dirty || error) && (
        <Card>
          {error && <p className="bad">{error}</p>}
          {dirty && (
            <div className="row end">
              <Btn onClick={() => setV(saved)}>Отменить</Btn>
              <Btn variant="gold" disabled={busy || !!error} onClick={() => run(() => put('/admin/settings/upgrade', v), 'Настройки «Апгрейда» сохранены', ['/admin/settings'])}>Сохранить</Btn>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
