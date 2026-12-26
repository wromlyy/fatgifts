// Заглушка Bot API для нагрузочного теста: подключается через node --require, в сеть ничего не уходит.
const Module = require('node:module');
const load = Module._load;
const replies = {
  getMe: { id: 1, is_bot: true, first_name: 'Load', username: 'load_test_bot' },
  getChatMember: { status: 'member' },
  sendMessage: { message_id: 1 },
  sendPhoto: { message_id: 1 },
};
Module._load = function (name, ...rest) {
  const lib = load.call(this, name, ...rest);
  if (name !== 'grammy' || lib.__stub) return lib;
  class Bot extends lib.Bot {
    constructor(...args) {
      super(...args);
      this.api.config.use(async (_next, method) => {
        await new Promise((r) => setTimeout(r, 80)); // обычная задержка api.telegram.org
        return { ok: true, result: replies[method] ?? true };
      });
    }
  }
  return new Proxy(lib, { get: (t, k) => (k === 'Bot' ? Bot : k === '__stub' ? true : t[k]) });
};
