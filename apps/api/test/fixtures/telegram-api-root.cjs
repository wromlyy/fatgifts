// Тест: направляет Bot API на локальный сервер (FAKE_TG_ROOT). Подключается через node --require.
const Module = require('node:module');
const load = Module._load;
let patched;
Module._load = function (name, ...rest) {
  const lib = load.call(this, name, ...rest);
  if (name !== 'grammy') return lib;
  if (!patched) {
    class Bot extends lib.Bot {
      constructor(token, options) {
        super(token, { ...options, client: { ...options?.client, apiRoot: process.env.FAKE_TG_ROOT } });
      }
    }
    patched = new Proxy(lib, { get: (t, k) => (k === 'Bot' ? Bot : t[k]) });
  }
  return patched;
};
