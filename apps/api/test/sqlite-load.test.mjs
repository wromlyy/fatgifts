import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { databaseOptions } = require('../dist/prisma/prisma.service.js');
const { SettingsService } = require('../dist/settings/settings.service.js');

test('SQLite pool applies lock wait to new connections and respects explicit pool size',()=>{
  const options=databaseOptions('file:/app/data/app.db?connection_limit=3');
  assert.equal(options.datasourceUrl,'file:/app/data/app.db?connection_limit=3&socket_timeout=10');
  assert.equal(options.transactionOptions.timeout,15000);
  assert.deepEqual(databaseOptions('postgresql://localhost/app'),{});
});

test('concurrent logins share settings reads and recover after errors',async()=>{
  let reads=0;
  const settings=new SettingsService({ setting:{ findMany:async()=>{
    if (++reads===1) throw Error('busy');
    return [];
  } } });
  await assert.rejects(settings.all(),/busy/);
  await Promise.all(Array.from({length:200},()=>Promise.all([settings.get('arena'),settings.content()])));
  assert.equal(reads,3);
  settings.invalidate();
  assert.equal((await settings.get('arena')).feePercent,5);
  assert.equal(reads,4);
});
