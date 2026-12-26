/**
 * Криптокошельки Telegram: @xRocket (Pay API v1), Wallet/Walt (Wallet Pay).
 * Только исходящие запросы: цена считается в USD (в xRocket переводится в монету счёта), оплата проверяется опросом по id счёта
 * с ключом владельца, поэтому вебхуки и их подписи не нужны.
 */
export const CRYPTO_PROVIDERS = ['xrocket', 'wallet'] as const;
export type CryptoProvider = (typeof CRYPTO_PROVIDERS)[number];
export type CryptoAsset = 'GRAM' | 'USDT';

export interface CryptoInvoiceInput {
  paymentId: string;
  usd: string;
  description: string;
  telegramId: string;
  asset: CryptoAsset;
  ttlSec: number;
}
export type CryptoStatus = 'PENDING' | 'PAID' | 'FAILED';

interface Api {
  /** Проверка ключа; возвращает название приложения. */
  check(token: string): Promise<string>;
  create(token: string, input: CryptoInvoiceInput): Promise<{ id: string; link: string }>;
  status(token: string, id: string): Promise<CryptoStatus>;
}

export class CryptoApiError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

async function call(url: string, init: { method?: string; headers: Record<string, string>; body?: unknown }): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new CryptoApiError('Сервис оплаты не отвечает');
  }
  const json: any = await res.json().catch(() => null);
  if (!res.ok || !json) {
    const reason = [...new Set([json?.title ?? json?.message, json?.detail].filter(Boolean))].join('. ');
    throw new CryptoApiError(res.status === 401 || res.status === 403 ? 'Ключ не подходит' : `Сервис оплаты вернул ошибку ${res.status}${reason ? `: ${reason.slice(0, 200)}` : ''}`, res.status);
  }
  return json;
}

const text = (v: unknown, what: string) => {
  if ((typeof v !== 'string' && typeof v !== 'number') || v === '') throw new CryptoApiError(`Сервис оплаты не вернул ${what}`);
  return String(v);
};

/** Код монеты Gram в сервисе: после переименования Toncoin он может отличаться. */
function gramCode(codes: string[]) {
  const code = ['GRAM', 'TON', 'TONCOIN'].find((c) => codes.includes(c));
  if (!code) throw new CryptoApiError('Gram сейчас недоступен, выберите USDT');
  return code;
}

const XROCKET = 'https://pay.api.xrocket.exchange/api/v1';
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const WALLET = 'https://pay.wallet.tg/wpay/store-api/v1';
const walletKey = (token: string) => ({ 'Wpay-Store-Api-Key': token });

/** Сумма в Gram по курсу xRocket, вверх до 0,0001. */
async function gramPrice(asset: string, usd: string) {
  const rows = (await call(`${XROCKET}/rates?base=USD&assets=${asset}&assets=BTC`, { headers: {} })) as { currency: string; rate: string }[];
  const rate = (code: string) => Number(rows.find((r) => r.currency === code)?.rate);
  const [gram, btc] = [rate(asset), rate('BTC')];
  if (!(gram > 0) || !(btc > 0) || !Number.isFinite(gram)) throw new CryptoApiError('Нет курса Gram, выберите USDT');
  // Биткоин показывает, в какую сторону отдан курс: доллары за монету или монеты за доллар.
  const dollars = btc > 1 ? gram : 1 / gram;
  return (Math.ceil(Number(((Number(usd) / dollars) * 10_000).toFixed(6))) / 10_000).toFixed(4);
}

export const CRYPTO_API: Record<CryptoProvider, Api> = {
  xrocket: {
    async check(token) {
      return text((await call(`${XROCKET}/app-info`, { headers: bearer(token) })).name, 'название приложения');
    },
    async create(token, i) {
      const asset = i.asset === 'USDT' ? 'USDT' : gramCode(((await call(`${XROCKET}/currencies?kind=crypto`, { headers: {} })) as { code: string }[]).map((c) => c.code));
      // Цена сразу в монете: счёт с ценой в USD xRocket отклонял (500 Not Implemented).
      const priceAmount = asset === 'USDT' ? i.usd : await gramPrice(asset, i.usd);
      const invoice = (body: Record<string, unknown>) => call(`${XROCKET}/invoices`, {
        method: 'POST', headers: bearer(token),
        // expiresIn у xRocket в миллисекундах.
        body: { priceAmount, priceCurrency: asset, numPayments: 1, description: i.description, expiresIn: i.ttlSec * 1000, ...body },
      });
      let r: any;
      try {
        r = await invoice({ payCurrencies: [asset], clientInvoiceId: i.paymentId });
      } catch (err) {
        if (!(err instanceof CryptoApiError) || err.status < 500) throw err;
        // Выбор монет оплаты может не поддерживаться: повтор без него, со своим номером счёта.
        r = await invoice({ clientInvoiceId: `${i.paymentId}-2` });
      }
      return { id: text(r.id, 'номер счёта'), link: text(r.links?.telegramMiniAppLink ?? r.links?.telegramBotLink, 'ссылку') };
    },
    async status(token, id) {
      const s = (await call(`${XROCKET}/invoice?invoiceId=${encodeURIComponent(id)}`, { headers: bearer(token) })).status;
      return s === 'paid' ? 'PAID' : s === 'expired' || s === 'cancelled' ? 'FAILED' : 'PENDING';
    },
  },
  wallet: {
    async check(token) {
      await call(`${WALLET}/reconciliation/order-amount`, { headers: walletKey(token) });
      return 'Wallet Pay';
    },
    async create(token, i) {
      const r = await call(`${WALLET}/order`, {
        method: 'POST', headers: walletKey(token),
        body: { amount: { currencyCode: 'USD', amount: i.usd }, description: i.description, externalId: i.paymentId, timeoutSeconds: i.ttlSec, customerTelegramUserId: Number(i.telegramId) },
      });
      return { id: text(r.data?.id, 'номер счёта'), link: text(r.data?.directPayLink ?? r.data?.payLink, 'ссылку') };
    },
    async status(token, id) {
      const s = (await call(`${WALLET}/order/preview?id=${encodeURIComponent(id)}`, { headers: walletKey(token) })).data?.status;
      return s === 'PAID' ? 'PAID' : s === 'EXPIRED' || s === 'CANCELLED' ? 'FAILED' : 'PENDING';
    },
  },
};
