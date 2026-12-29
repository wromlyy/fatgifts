import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClockCounterClockwise, Question, Users } from '@phosphor-icons/react';
import { arenaPayout, RESULT_MS, THROW_MS, type ArenaState } from '@fw/shared';
import { queryClient, useInventory, useMe } from '../hooks';
import { get, post, randomKey } from '../lib/api';
import { haptic } from '../lib/tg';
import { errorText, guarded, useApp } from '../store';
import { PrizeImage, ScreenHeader, StarIcon } from '../ui/common';
import { GlassModal } from '../ui/glass';
import { ArenaBoard, color } from './ArenaBoard';
import './arena.css';

const queryKey = ['arena'];
const fmt = (n: number) => n.toLocaleString('ru-RU');
const percent = (n: number) => (n*100).toLocaleString('ru-RU',{maximumFractionDigits:2})+'%';
function refresh() {
  for (const key of ['me','inventory']) void queryClient.invalidateQueries({ queryKey: [key] });
}

export function ArenaScreen() {
  const query = useQuery({ queryKey, queryFn: () => get<ArenaState>('/arena'), staleTime: 0,
    // Банк пуст — спешить некуда; пошёл отсчёт — следим каждую секунду.
    refetchInterval: (q) => (q.state.data && !q.state.data.closes ? 2500 : 1100), refetchOnWindowFocus: true, gcTime: 0 });
  const me = useMe().data;
  const inv = useInventory();
  const toast = useApp(s => s.toast);
  const [time, tick] = useState(Date.now);
  const [amount, setAmount] = useState('10');
  const [giftMode, setGiftMode] = useState(false);
  const [selected, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [modal, show] = useState('');
  const pending = useRef<{ signature: string; key: string }>();
  const r = query.data;
  // Пока банк пуст, часам идти незачем.
  const running = !!r?.closes;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running]);
  const settled = r && r.history[0]?.id === r.id;
  const participated = r?.players.some(p => p.mine);
  const lastEntry = useRef<number>();
  useEffect(() => {
    if (!r) return;
    if (lastEntry.current && lastEntry.current !== r.id) refresh();
    lastEntry.current = participated ? r.id : undefined;
    if (settled && participated) refresh();
  }, [r?.id, settled, participated]);
  const coins = me?.coins ?? 0;
  const header = <ScreenHeader title="Арена" coins={coins}/>;
  if (!r) return <>{header}<button className="field" onClick={() => query.refetch()}>{query.isError ? 'Повторить загрузку' : 'Подключаемся к арене…'}</button></>;
  const { players, closes, fee, winner, id } = r;
  const total = players.reduce((n,p) => n+p.stake,0);
  const mine = players.find(p => p.mine)?.stake ?? 0;
  const offset = r.now-query.dataUpdatedAt;
  const elapsed = Math.max(time,query.dataUpdatedAt)+offset-closes;
  const open = !closes || elapsed < 0;
  const result = winner !== null && settled;
  const remaining = Math.max(0,Math.ceil(((result ? THROW_MS+RESULT_MS : open ? 0 : THROW_MS)-elapsed)/1000));
  const gifts = inv.data?.items.filter(i => i.status === 'OWNED' && i.prize.coinValue >= 10 && i.prize.coinValue <= 1000000) ?? [];
  const gift = giftMode ? gifts.find(i=>i.id===selected) : undefined;
  const stake = giftMode ? gift?.prize.coinValue ?? 0 : Number(amount);
  const valid = stake >= 10 && stake <= 1000000 && (giftMode || stake <= coins);
  const extra = valid && open ? stake : 0;
  const status = result ? 'Новый банк' : !open ? 'Бросок' : players.length < 2 ? 'Ждём соперника' : 'Приём ставок';
  async function bet() {
    if (!open || busy || !valid) return;
    const data = { id, fee, amount: stake, gift: gift?.id };
    const signature = JSON.stringify(data);
    if (pending.current?.signature !== signature) pending.current = { signature, key: randomKey() };
    const key = pending.current.key;
    setBusy(true);
    try {
      const next = await guarded(() => post<ArenaState>('/arena/bet',{ ...data, key }));
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey,next);
      pending.current = undefined;
      haptic.light();
      select('');
      toast('Ставка принята · '+fmt(stake)+' ★','success');
    } catch (err) {
      toast(errorText(err),'error');
      void query.refetch();
    } finally { refresh(); setBusy(false); }
  }
  return <div className="arena">
    {header}
    <div className="arena-line">
      <strong>{fmt(total)} <StarIcon size={19}/></strong>
      <span>{query.isError ? 'Переподключение…' : status}</span>
      <button aria-label="История" onClick={()=>show('История')}><ClockCounterClockwise size={21}/></button>
      <button aria-label="Правила" onClick={()=>show('Правила')}><Question size={21}/></button>
    </div>
    <div className={players.length ? 'arena-stage filled' : 'arena-stage'}>
      <ArenaBoard round={r} offset={offset} result={!!result}/>
      {open && players.length > 1 && <b className="arena-counter" style={{background:'conic-gradient(#ffc91f '+remaining*5+'%, #dbe2f2 0)'}}><span>{remaining}</span></b>}
      {result && <div className="arena-win" role="status">♛ {players[winner].mine ? 'Вы выиграли' : players[winner].name} · +{fmt(arenaPayout(total,fee))} ★</div>}
    </div>
    <div className="arena-line arena-meta">
      <span>Банк #{id}, комиссия {fee}%</span>
      <span>{closes && (players.length===1 || !open) ? (open ? 'Возврат через ' : '')+remaining+' с' : ''}</span>
      <button onClick={()=>show('Игроки')}><Users size={17}/> {players.length}</button>
    </div>
    <div className="seg-ctl">{['Балансом','Подарком'].map((label,i)=>
      <button key={label} aria-pressed={giftMode===!!i} onClick={()=>setGiftMode(!!i)}>{label}</button>)}</div>
    {giftMode ? <div className="arena-gifts">
      {gifts.map(i => <button key={i.id} aria-label={i.prize.name} aria-pressed={selected===i.id} onClick={()=>select(i.id)}>
        <PrizeImage size={40} prize={i.prize}/>{i.prize.coinValue} ★</button>)}
      {!gifts.length && <span>Нет доступных подарков от 10 ★</span>}
    </div> : <>
      <div className="arena-line arena-input"><StarIcon/><input inputMode="numeric" aria-label="Ставка" placeholder="От 10" value={amount} onChange={e=>setAmount(e.target.value.replace(/\D/g,'').slice(0,7))}/>
        <button onClick={()=>setAmount(String(Math.min(coins,1000000)))}>МАКС</button></div>
      <div className="arena-presets">{[10,100,500,1000].map(n=><button key={n} aria-pressed={stake===n} onClick={()=>setAmount(String(n))}>{fmt(n)} <em>★</em></button>)}</div>
    </>}
    <button className="btn btn-primary arena-action" disabled={!open || busy || !valid || query.isError} onClick={bet}>
      {!open ? status+', '+remaining+' с' : busy ? 'Принимаем…' : giftMode && !gift ? 'Выберите подарок' : stake < 10 ? 'Минимум 10 ★' : stake > 1000000 ? 'Максимум 1 000 000 ★' : !valid ? 'Недостаточно звёзд' : (gift ? 'Обменять и поставить ' : mine ? 'Добавить ' : 'Поставить ')+fmt(stake)+' ★'}
    </button>
    <div className="arena-stats">
      <span>В банке<b>{fmt(mine)} ★</b></span>
      <span>{extra ? 'Доля со ставкой' : 'Ваша доля'}<b>{percent((mine+extra)/(total+extra || 1))}</b></span>
      <span>К выплате<b>{fmt(arenaPayout(total+extra, fee))} ★</b></span>
    </div>
    <GlassModal className="arena-modal" title={modal} open={!!modal} onClose={()=>show('')}>
      {modal==='Правила' && <div className="space-y-3">
        <p>Ставьте от 10 внутренних звёзд или обменяйте подарок по цене из инвентаря. Повторные ставки складываются.</p>
        <p>Если за минуту никто не присоединится, вернём звёзды и подарки. Со второго игрока начинается отсчёт 20 секунд.</p>
        <p>Шанс победы равен вашей доле банка. Сервер выбирает победителя при закрытии ставок. Шар показывает результат.</p>
        <p>Бот удерживает {fee}% банка с округлением до ближайшей звезды. Победитель получает остаток внутренними звёздами, остальные теряют ставки.</p>
      </div>}
      {modal==='Игроки' && players.map((p,i)=><div className="arena-row" key={i}><b style={{color:color(i)}}>{p.mine?'Вы':p.name}</b><span>{fmt(p.stake)} ★ · {percent(p.stake/total)}</span></div>)}
      {modal==='История' && r.history.map(h=><div key={h.id} className="arena-row"><b>#{h.id} · {h.name}</b><span>{fmt(h.payout)} ★</span></div>)}
      {((modal==='Игроки' && !total) || (modal==='История' && !r.history.length)) && 'Пока пусто'}
    </GlassModal>
  </div>;
}
