import type { MeDto } from '@fw/shared';
import { setMe } from '../hooks';
import { get, post } from './api';
import { openInvoice } from './tg';

/** Счёт Telegram Stars → оплата → ожидание зачисления. */
export async function payStars(path: string, body: unknown): Promise<'paid' | 'cancelled' | 'failed' | 'pending'> {
  const inv = await post<{ paymentId: string; link: string }>(path, body);
  const status = await openInvoice(inv.link);
  if (status !== 'paid') return status;
  for (let i = 0; i < 10; i++) {
    const r = await get<{ status: string; me: MeDto }>(`/payments/${inv.paymentId}`).catch(() => null);
    if (r?.status === 'PAID') {
      setMe(r.me);
      break;
    }
    await new Promise((res) => setTimeout(res, 1200));
  }
  return status;
}
