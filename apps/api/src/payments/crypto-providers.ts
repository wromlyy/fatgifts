/**
 * Криптокошельки Telegram: @CryptoBot (Crypto Pay), @xRocket (Pay API v1), Wallet/Walt (Wallet Pay).
 * Только исходящие запросы: счёт выставляется в USD, оплата проверяется опросом по id счёта
 * с ключом владельца, поэтому вебхуки и их подписи не нужны.
 */
export const CRYPTO_PROVIDERS = ['cryptobot', 'xrocket', 'wallet'] as const;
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

export class CryptoApiError extends Error {}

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
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) {
    const reason = json?.error?.name ?? json?.title ?? json?.message ?? '';
    throw new CryptoApiError(res.status === 401 || res.status === 403 ? 'Ключ не подходит' : `Сервис оплаты вернул ошибку ${res.status}${reason ? `: ${String(reason).slice(0, 120)}` : ''}`);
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

const CRYPTOBOT = 'https://pay.crypt.bot/api';
async function cryptobot(token: string, method: string, body?: unknown) {
  const r = await call(`${CRYPTOBOT}/${method}`, { method: body ? 'POST' : 'GET', headers: { 'Crypto-Pay-API-Token': token }, body });
  if (!r.ok) throw new CryptoApiError(`CryptoBot: ${r.error?.name ?? 'ошибка'}`);
  return r.result;
}

const XROCKET = 'https://pay.api.xrocket.exchange/api/v1';
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const WALLET = 'https://pay.wallet.tg/wpay/store-api/v1';
const walletKey = (token: string) => ({ 'Wpay-Store-Api-Key': token });

export const CRYPTO_API: Record<CryptoProvider, Api> = {
  cryptobot: {
    async check(token) {
      return text((await cryptobot(token, 'getMe')).name, 'название приложения');
    },
    async create(token, i) {
      const asset = i.asset === 'USDT' ? 'USDT' : gramCode(((await cryptobot(token, 'getCurrencies')) as { code: string }[]).map((c) => c.code));
      const r = await cryptobot(token, 'createInvoice', {
        currency_type: 'fiat', fiat: 'USD', accepted_assets: asset, amount: i.usd, description: i.description, payload: i.paymentId, expires_in: i.ttlSec, allow_comments: false,
      });
      return { id: text(r.invoice_id, 'номер счёта'), link: text(r.mini_app_invoice_url ?? r.bot_invoice_url, 'ссылку') };
    },
    async status(token, id) {
      const r = await cryptobot(token, `getInvoices?invoice_ids=${encodeURIComponent(id)}`);
      const s = r.items?.find((x: { invoice_id: number }) => String(x.invoice_id) === id)?.status;
      return s === 'paid' ? 'PAID' : s === 'expired' ? 'FAILED' : 'PENDING';
    },
  },
  xrocket: {
    async check(token) {
      return text((await call(`${XROCKET}/app-info`, { headers: bearer(token) })).name, 'название приложения');
    },
    async create(token, i) {
      const asset = i.asset === 'USDT' ? 'USDT' : gramCode(((await call(`${XROCKET}/currencies?kind=crypto`, { headers: {} })) as { code: string }[]).map((c) => c.code));
      const r = await call(`${XROCKET}/invoices`, {
        method: 'POST', headers: bearer(token),
        // expiresIn у xRocket в миллисекундах.
        body: { priceAmount: i.usd, priceCurrency: 'USD', payCurrencies: [asset], numPayments: 1, clientInvoiceId: i.paymentId, description: i.description, expiresIn: i.ttlSec * 1000, customer: { telegramId: i.telegramId } },
      });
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
