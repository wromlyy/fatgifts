import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { ArenaController } = require('../dist/api/arena.controller.js');
const { arenaWinner, arenaPayout, THROW_MS, RESULT_MS } = require('@fw/shared');

test('tickets cover the bank in exact proportion and fee rounds once', () => {
  const players = [{stake:10},{stake:30},{stake:60}];
  const counts = [0,0,0];
  for (let i=0; i<100; i++) counts[arenaWinner(players,i)]++;
  assert.deepEqual(counts,[10,30,60]);
  assert.throws(()=>arenaWinner(players,100));
  assert.equal(arenaPayout(1142,5),1085);
  assert.equal(arenaPayout(100,0),100);
});

function fixture() {
  const state = { row:null, balance:{a:100,b:100}, events:[], gift:'OWNED', fee:5 };
  const db = {
    systemMeta: {
      findUnique:()=>state.row,
      create:({data})=>{ state.row=data; },
      updateMany:({where,data})=>{
        assert.equal(where.value,state.row.value);
        state.row={...state.row,...data};
        return {count:1};
      },
    },
    user:{
      updateMany:({where,data})=>{
        if (state.balance[where.id]<where.coins.gte) return {count:0};
        state.balance[where.id]-=data.coins.decrement;
        return {count:1};
      },
      update:({where,data})=>{ state.balance[where.id]+=data.coins.increment; },
    },
    inventoryItem:{updateMany:({where,data})=>{
      if (where.userId!=='a' || state.gift!==where.status || (where.prize && where.prize.coinValue!==15)) return {count:0};
      state.gift=data.status;
      return {count:1};
    }},
    auditEvent:{create:({data})=>state.events.push(data)},
    $transaction:fn=>fn(db),
  };
  state.restart=()=>new ArenaController(db,{get:()=>({feePercent:state.fee})});
  return state;
}
const a={id:'a',firstName:'A'}, b={id:'b',firstName:'B'};
const bet={key:'test-key',id:1,amount:40,fee:5};

test('duplicate bet, insufficient funds, frozen fee, restart and exactly one payout',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000000});
  const f=fixture(), api=f.restart();
  await Promise.all([api.bet(a,bet),api.bet(a,bet)]);
  assert.equal(f.balance.a,60);
  await assert.rejects(api.bet(a,{...bet,key:'too-large',amount:70}));
  f.fee=10;
  const r=await api.bet(b,{...bet,amount:60});
  assert.equal(r.closes,Date.now()+20000);
  assert.equal(r.players[0].mine,false);
  assert.equal(r.players[1].mine,true);
  assert.equal(r.fee,5);
  t.mock.timers.tick(20000);
  await assert.rejects(api.bet(a,{...bet,key:'too-late'}));
  const {winner}=await api.state(a);
  assert.ok([0,1].includes(winner));
  t.mock.timers.tick(THROW_MS);
  const restarted=f.restart();
  await Promise.all([restarted.state(a),restarted.state(b)]);
  assert.equal(f.balance.a+f.balance.b,195);
  assert.equal(f.events.filter(e=>e.type==='ARENA_WIN').length,1);
  t.mock.timers.tick(RESULT_MS);
  const next=await restarted.state(a);
  assert.equal(next.id,2);
  assert.equal(next.fee,10);
  assert.equal(next.history[0].payout,95);
  await assert.rejects(restarted.bet(a,bet));
});

test('solo player recovers both gifts and stars after timeout',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000000});
  const f=fixture(), api=f.restart();
  await api.bet(a,bet);
  const gift={...bet,gift:'item',key:'gift-key',amount:15};
  await assert.rejects(api.bet(b,gift));
  await assert.rejects(api.bet(a,{...gift,amount:20}));
  const r=await api.bet(a,gift);
  assert.equal(r.players[0].stake,55);
  await assert.rejects(api.bet(a,{...gift,key:'reuse-key'}));
  t.mock.timers.tick(60000);
  assert.equal((await api.state(a)).players.length,0);
  assert.equal(f.balance.a,100);
  assert.equal(f.gift,'OWNED');
});

test('concurrent spectators share a committed snapshot without leaking mine flags',async()=>{
  const f=fixture(), api=f.restart();
  await api.bet(a,bet);
  await api.bet(b,bet);
  const views=await Promise.all(Array.from({length:200},(_,i)=>api.state(i%2?a:b)));
  views.forEach((v,i)=>assert.equal(v.players[0].mine,Boolean(i%2)));
  assert.equal(f.events.length,2);
});
