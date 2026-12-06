import { Injectable } from '@nestjs/common';
import type { Prize, User } from '@prisma/client';
import { GiftAccountService, normalizeMtError } from './gift-account.service';
import { NFT_MANUAL_MESSAGE } from './nft-transfer.core';

export type SendOutcome =
  | { ok: true; stars: number }
  /** Временная ошибка — повторить позже (FloodWait, сеть, баланс). */
  | { ok: false; retry: true; code: string; message: string; waitSec?: number }
  /** Окончательная ошибка — заявка «Ошибка», подарок возвращается в копилку. */
  | { ok: false; retry: false; code: string; message: string; userMessage: string }
  /** Ручной режим: ждёт действия админа. */
  | { ok: false; manual: true; code: string; message: string; userMessage?: string };

export interface GiftSender {
  readonly mode: 'USERBOT' | 'MANUAL';
  send(user: User, prize: Prize, opts: { message?: string; hideName?: boolean }): Promise<SendOutcome>;
}

const USER_MESSAGES: Record<string, string> = {
  USER_PRIVACY_RESTRICTED: 'настройки приватности запрещают получать подарки. Разрешите подарки в Telegram (Конфиденциальность → Подарки) и попробуйте снова',
  PEER_ID_INVALID: 'не удалось найти ваш аккаунт. Напишите любое сообщение подарочному аккаунту и повторите вывод',
  PEER_UNRESOLVED: 'не удалось найти ваш аккаунт. Напишите любое сообщение подарочному аккаунту и повторите вывод',
  USER_IS_BLOCKED: 'вы заблокировали подарочный аккаунт. Разблокируйте его и повторите вывод',
  YOU_BLOCKED_USER: 'получатель недоступен',
  USER_DEACTIVATED: 'аккаунт получателя удалён',
  INPUT_USER_DEACTIVATED: 'аккаунт получателя удалён',
  STARGIFT_INVALID: 'этот подарок больше недоступен в каталоге Telegram',
  STARGIFT_SOLD_OUT: 'этот подарок закончился в каталоге Telegram',
  STARGIFT_USAGE_LIMITED: 'этот подарок закончился в каталоге Telegram',
  GIFT_NOT_MAPPED: 'подарок временно нельзя вывести',
};

const RETRYABLE = new Set([
  'FLOOD_WAIT',
  'BALANCE_TOO_LOW',
  'STARS_BALANCE_TOO_LOW',
  'GIFT_ACCOUNT_DISCONNECTED',
  'AUTH_KEY_UNREGISTERED',
  'SESSION_REVOKED',
  'AUTH_KEY_DUPLICATED',
  'TIMEOUT',
  'UNKNOWN',
  'RPC_CALL_FAIL',
  'INTERNAL',
]);

/** Основной отправитель: юзербот gramJS. */
@Injectable()
export class UserbotGiftSender implements GiftSender {
  readonly mode = 'USERBOT' as const;

  constructor(private readonly account: GiftAccountService) {}

  async send(user: User, prize: Prize, opts: { message?: string; hideName?: boolean }): Promise<SendOutcome> {
    if (prize.type === 'NFT' && prize.nftSlug && prize.nftNumber) return this.sendNft(user, prize.nftSlug, prize.nftNumber);
    if (!prize.telegramGiftId) {
      return { ok: false, retry: false, code: 'GIFT_NOT_MAPPED', message: 'telegramGiftId не задан', userMessage: USER_MESSAGES.GIFT_NOT_MAPPED };
    }
    try {
      const { stars } = await this.account.sendGift(user, prize.telegramGiftId, opts);
      return { ok: true, stars };
    } catch (err) {
      const e = normalizeMtError(err);
      await this.account.handleSendError(e);
      const code = /BALANCE/.test(e.code) ? 'BALANCE_TOO_LOW' : e.code;
      if (RETRYABLE.has(code) || /TIMEOUT|NETWORK|ECONN/.test(e.message)) {
        return { ok: false, retry: true, code, message: e.message, waitSec: e.seconds };
      }
      return {
        ok: false,
        retry: false,
        code,
        message: e.message,
        userMessage: USER_MESSAGES[code] ?? 'не удалось отправить подарок, попробуйте позже',
      };
    }
  }

  private async sendNft(user: User, slug: string, num: number): Promise<SendOutcome> {
    const out = await sendNftVia(this.account, user, slug, num);
    if (!out.ok && 'retry' in out && out.retry) await this.account.handleSendError({ code: out.code, message: out.message, seconds: out.waitSec });
    return out;
  }
}

export interface NftTransferAccount {
  transferNft(user: User, slug: string, num: number): Promise<{ stars: number }>;
}

/** Передача NFT с подарочного аккаунта: нет на аккаунте → ручная выдача (приз у игрока не теряется). */
export async function sendNftVia(account: NftTransferAccount, user: User, slug: string, num: number): Promise<SendOutcome> {
  try {
    const { stars } = await account.transferNft(user, slug, num);
    return { ok: true, stars };
  } catch (err) {
    const e = normalizeMtError(err);
    if (e.code === 'NFT_NOT_OWNED') return { ok: false, manual: true, code: 'NFT_NOT_OWNED', message: `NFT ${slug}-${num} нет на подарочном аккаунте`, userMessage: NFT_MANUAL_MESSAGE };
    if (e.code === 'NFT_TRANSFER_COOLDOWN' || /^STARGIFT_TRANSFER_TOO_EARLY/.test(e.code)) {
      const sec = Number(/(\d+)/.exec(e.message)?.[1] ?? 3600);
      return { ok: false, retry: true, code: 'NFT_TRANSFER_COOLDOWN', message: e.message, waitSec: Math.min(sec, 7 * 86400) };
    }
    if (e.code === 'FLOOD_WAIT' || RETRYABLE.has(e.code) || /BALANCE/.test(e.code)) return { ok: false, retry: true, code: /BALANCE/.test(e.code) ? 'BALANCE_TOO_LOW' : e.code, message: e.message, waitSec: e.seconds };
    return { ok: false, manual: true, code: e.code, message: e.message, userMessage: NFT_MANUAL_MESSAGE };
  }
}

/** Запасной режим: заявки ждут ручной отправки из админки. */
@Injectable()
export class ManualGiftSender implements GiftSender {
  readonly mode = 'MANUAL' as const;

  async send(): Promise<SendOutcome> {
    return { ok: false, manual: true, code: 'MANUAL_MODE', message: 'Ручной режим отправки' };
  }
}
