import { Injectable, Logger } from '@nestjs/common';
import type { Bot, Context } from 'grammy';
import type { Broadcast } from '@prisma/client';
import { DEFAULT_CONTENT, can, entitiesToTgHtml, escapeTg, parseNftLink, parseTgHtml, sanitizeTgHtml, splitTgHtml, tgTextLength, tgEmojiIds, tgPlainText, type Permission, type TgEntity } from '@fw/shared';
import { NftRenderService } from '../gifts/nft-render.service';
import { EmojiService } from '../system/emoji.service';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from '../telegram/telegram.service';
import { KvService } from '../common/kv.service';
import { SettingsService } from '../settings/settings.service';
import { AuditService } from '../common/audit.service';
import { resolveAdmin, type AdminPrincipal } from '../admin/admin-auth';
import { GiveawayInputSchema, GiveawaysService, prizeHtml, type GiveawayInput } from '../giveaways/giveaways.service';
import { StorageService } from '../system/storage.service';
import { IpGuardService } from '../risk/ip-guard.service';
import { NftPrizeService } from '../gifts/nft-prize.service';

/** Ссылка на NFT из шага nft_link: хранится в KV, в callback_data только вес. */
const NFT_DRAFT = (uid: number) => `admin:nft:draft:${uid}`;
import { DURATIONS, GW_DRAFT_KEY, GW_DRAFT_TTL_SEC, draftToInput, emptyDraft, endFromDuration, fitsCallback, giveawayMediaType, missingFields, nftCaption, parseEndInput, parsePrizeText, type GwChannel, type GwDraft } from './gw-wizard';
import { BroadcastService } from './broadcast.service';
import { ChatsService } from '../channels/chats.service';
import { MessagingService, stripButtonIcons } from '../system/messaging.service';
import { fill, parseJson, startOfUtcDay } from '../common/util';
import { CollectiblesService } from '../game/collectibles.service';
import { WelcomeService } from './welcome.service';
import { WithdrawalService } from '../gifts/withdrawal.service';

type Btn = { text: string; style?: 'primary' | 'success' | 'danger'; callback_data?: string; url?: string; web_app?: { url: string }; switch_inline_query_chosen_chat?: { query: string; allow_user_chats?: boolean; allow_group_chats?: boolean; allow_channel_chats?: boolean } };
type Kb = { inline_keyboard: Btn[][] };
interface Draft {
  html: string;
  mediaUrl: string | null;
  mediaType: 'PHOTO' | 'VIDEO' | 'ANIMATION' | null;
  buttons: { text: string; url?: string; webApp?: boolean; path?: string; check?: { chatId: string; spins: number } }[][];
  target?: { dm: boolean; chats: string[]; inline?: boolean };
}
interface Grant {
  who: string;
  coins: number;
  spins: number;
  premium: number;
  col: { id: string; name: string; count: number } | null;
}
type State = { step: 'bc_msg' } | { step: 'bc_btn'; draft: Draft } | { step: 'bc_target'; draft: Draft } | { step: 'grant' } | { step: 'grant_all'; grant: Grant } | { step: 'reply'; ticketId: string } | { step: 'welcome' }
  | { step: 'gw_title' } | { step: 'gw_text' } | { step: 'gw_prize' } | { step: 'gw_winners' } | { step: 'gw_conds' } | { step: 'gw_end' } | { step: 'gw_preview' }
  | { step: 'gw_nft' } | { step: 'gw_edit_nft'; id: string }
  | { step: 'gw_edit_text'; id: string } | { step: 'gw_edit_time'; id: string }
  | { step: 'nft_link' };

const STATE = (id: number | string) => `admbot:${id}`;
const plain = (html: string) => tgPlainText(parseTgHtml(html));
const ICON: Record<string, string> = { DRAFT: '📝', SCHEDULED: '🕒', ACTIVE: '🟢', FINISHED: '🏁', CANCELLED: '⛔' };

/**
 * Вторая админка — прямо в боте, кнопками:
 *  • статистика, розыгрыши (итоги, выдача, публикация в канал через инлайн), рассылка «перешли сообщение»,
 *    начисление баланса, ответы в поддержку;
 *  • инлайн-режим: в канале админ пишет @бот, выбирает розыгрыш или рассылку — пост уходит с кнопками
 *    (Telegram отправляет его от имени админа, поэтому web_app-кнопки заменены ссылками на Mini App).
 */
@Injectable()
export class AdminBotService {
  private readonly logger = new Logger(AdminBotService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly kv: KvService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly giveaways: GiveawaysService,
    private readonly broadcasts: BroadcastService,
    private readonly chats: ChatsService,
    private readonly messaging: MessagingService,
    private readonly collectibles: CollectiblesService,
    private readonly welcome: WelcomeService,
    private readonly emoji: EmojiService,
    private readonly storage: StorageService,
    private readonly ipGuard: IpGuardService,
    private readonly nftPrizes: NftPrizeService,
    private readonly nftRender: NftRenderService,
    private readonly withdrawals: WithdrawalService,
  ) {}

  /** ID премиум-эмодзи из присланного текста — в библиотеку, чтобы Mini App мог их показать (/api/emoji/:id). */
  private async rememberEmoji(html: string, by: number | string) {
    await this.emoji.remember(tgEmojiIds(html), String(by)).catch((err) => this.logger.warn({ msg: 'emoji remember failed', error: String(err) }));
  }

  private async admin(id: number | string | undefined, perm?: Permission): Promise<AdminPrincipal | null> {
    if (!id) return null;
    const a = await resolveAdmin(this.prisma, String(id));
    return a && (!perm || can(a.role, perm)) ? a : null;
  }

  private getState(id: number) {
    return this.kv.getJson<State>(STATE(id));
  }
  private setState(id: number, s: State | null) {
    // Шаги мастера розыгрыша живут сутки, как и черновик; остальные — 30 минут.
    return s ? this.kv.setJson(STATE(id), s, s.step.startsWith('gw_') ? GW_DRAFT_TTL_SEC : 1800) : this.kv.del(STATE(id));
  }

  /** Отправить/отредактировать с запасным вариантом без премиум-эмодзи. */
  private async show(ctx: Context, html: string, kb?: Kb, edit = false) {
    if (tgTextLength(html) > 4096 && ctx.chat) {
      await this.messaging.send(ctx.chat.id, { html, replyMarkup: kb });
      return;
    }
    const opts = { parse_mode: 'HTML' as const, reply_markup: kb as never, link_preview_options: { is_disabled: true } };
    const run = (h: string) => (edit && ctx.callbackQuery?.message ? ctx.editMessageText(h, opts) : ctx.reply(h, opts));
    try {
      await run(html);
    } catch (err) {
      const d = TelegramService.describe(err);
      if (/not modified/i.test(d.description)) return;
      if (d.code === 400 && html.includes('<tg-emoji')) {
        await run(sanitizeTgHtml(html, { customEmoji: false })).catch(() => ctx.reply(sanitizeTgHtml(html, { customEmoji: false }), opts));
        return;
      }
      if (edit) await ctx.reply(html, opts).catch(() => undefined);
      else throw err;
    }
  }

  register(bot: Bot) {
    bot.command(['admin', 'menu'], async (ctx, next) => {
      if (ctx.chat?.type !== 'private' || !(await this.admin(ctx.from?.id))) return next();
      await this.setState(ctx.from!.id, null);
      await this.home(ctx, false);
    });
    bot.command('cancel', async (ctx, next) => {
      if (!(await this.admin(ctx.from?.id))) return next();
      await this.setState(ctx.from!.id, null);
      await this.kv.del(GW_DRAFT_KEY(ctx.from!.id));
      await this.home(ctx, false, 'Отменено.');
    });
    bot.callbackQuery(/^ab:/, (ctx) => this.onCallback(ctx));
    // Шаги мастеров (рассылка, начисление, ответ) — раньше остальных обработчиков сообщений.
    bot.on('message', async (ctx, next) => {
      if (ctx.chat.type !== 'private' || !ctx.from) return next();
      const st = await this.getState(ctx.from.id);
      if (!st || !(await this.admin(ctx.from.id))) return next();
      await this.onStep(ctx, st);
    });
    bot.on('inline_query', (ctx) => this.onInline(ctx));
    bot.on('chosen_inline_result', async (ctx) => {
      const r = ctx.chosenInlineResult;
      await this.audit.event('INLINE_POST', { by: String(r.from.id), result: r.result_id }).catch(() => undefined);
    });
  }

  // ================================================================ Главное меню

  async home(ctx: Context, edit: boolean, note?: string) {
    const today = startOfUtcDay();
    const [users, newToday, spinsToday, stars, active, wd, support] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { createdAt: { gte: today } } }),
      this.prisma.spin.count({ where: { createdAt: { gte: today } } }),
      this.prisma.payment.aggregate({ where: { status: 'PAID', paidAt: { gte: today } }, _sum: { amountStars: true } }),
      this.prisma.giveaway.count({ where: { status: 'ACTIVE' } }),
      this.prisma.withdrawalRequest.count({ where: { status: { in: ['PENDING', 'PROCESSING'] } } }),
      this.prisma.supportTicket.count({ where: { status: 'OPEN' } }),
    ]);
    const { appName } = await this.settings.get('branding');
    const html = `${note ? `${escapeTg(note)}\n\n` : ''}<b>${escapeTg(appName)} · админ-панель</b>\n\n👥 Игроков: <b>${users}</b> (+${newToday} сегодня)\n🎡 Прокрутов сегодня: <b>${spinsToday}</b>\n⭐ Stars сегодня: <b>${stars._sum.amountStars ?? 0}</b>\n🎁 Активных розыгрышей: <b>${active}</b>\n📦 Выводов в очереди: <b>${wd}</b>\n💬 Новых обращений: <b>${support}</b>`;
    const web = this.telegram.webAppUrl('/admin/');
    const kb: Kb = {
      inline_keyboard: [
        [{ text: '🎁 Розыгрыши', callback_data: 'ab:gw' }, { text: '📣 Рассылка', callback_data: 'ab:bc' }],
        [{ text: '💎 NFT-призы', callback_data: 'ab:nft' }, { text: '🌐 IP', callback_data: 'ab:ip' }],
        [{ text: '💰 Начислить', callback_data: 'ab:gr' }, { text: `💬 Поддержка${support ? ` (${support})` : ''}`, callback_data: 'ab:sp' }],
        [{ text: '👋 Приветствие', callback_data: 'ab:wl' }],
        [{ text: '🔄 Обновить', callback_data: 'ab:home' }, web.startsWith('https://') ? { text: '🖥 Полная админка', web_app: { url: web } } : { text: '🖥 Полная админка', url: web }],
      ],
    };
    await this.show(ctx, html, kb, edit);
  }

  private back(to = 'ab:home', text = '⬅️ Назад'): Btn[] {
    return [{ text, callback_data: to }];
  }

  // ================================================================ Кнопки

  private async onCallback(ctx: Context) {
    const data = ctx.callbackQuery!.data!;
    const from = ctx.from!;
    const a = await this.admin(from.id);
    if (!a) return ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
    const [, cmd, arg] = data.split(':');
    try {
      if (/^gw./.test(cmd) && !can(a.role, 'giveaways.manage')) throw new Error('Нет права на розыгрыши');
      switch (cmd) {
        case 'wa':
        case 'wr':
        case 'wdone': {
          if (ctx.chat?.type !== 'private' || !can(a.role, 'withdrawals.manage')) throw new Error('Нет права подтверждать вывод');
          let processed: boolean;
          let manual = false;
          let text: string;
          if (cmd === 'wa') {
            const result = await this.withdrawals.approveReview(arg, a.telegramId);
            processed = Boolean(result);
            manual = result === 'manual';
            text = manual ? '✅ Принято. Отправьте подарок игроку вручную и нажмите «Выдано».' : '✅ Принято. Заявка в очереди отправки.';
          } else if (cmd === 'wdone') {
            processed = await this.withdrawals.completeManualReview(arg, a.telegramId);
            text = '✅ Выдача подтверждена. Игрок получит уведомление.';
          } else {
            processed = Boolean(await this.withdrawals.returnToInventory(arg, 'REJECTED', {
              rejectReason: 'Отклонено администратором',
              userMessage: 'Подарок возвращён в инвентарь',
              handledBy: a.telegramId,
            }, true));
            text = '❌ Отклонено. Подарок возвращён.';
          }
          await ctx.answerCallbackQuery({
            text: processed ? text : 'Заявка уже обработана, принята другим админом или требует проверки.',
            show_alert: !processed,
          });
          if (processed) {
            await this.audit.admin(a, cmd === 'wa' ? 'withdrawals.bot_approve' : cmd === 'wdone' ? 'withdrawals.bot_mark_sent' : 'withdrawals.bot_reject', arg);
            const original = ctx.callbackQuery?.message;
            if (original && 'text' in original && original.text) {
              const inline_keyboard = manual ? [[
                { text: '✅ Выдано', callback_data: `ab:wdone:${arg}` },
                { text: '❌ Отклонить', callback_data: `ab:wr:${arg}` },
              ]] : [];
              await ctx.editMessageText(`${original.text}\n\n${text}`, { reply_markup: { inline_keyboard } }).catch(() => undefined);
            }
          }
          return;
        }
        case 'home':
          await this.setState(from.id, null);
          await this.home(ctx, true);
          break;
        case 'ip': {
          if (!can(a.role, 'risk.manage')) throw new Error('Нет права на антифрод');
          const { top, settings } = await this.ipGuard.overview();
          const rows = top.filter((r) => !r.private).slice(0, 10);
          const head = `🌐 <b>Входы и IP</b>\nЗащита: ${settings.enabled ? 'включена' : 'выключена'} · не больше ${settings.maxAccountsPerIp} аккаунтов с IP за ${settings.windowHours} ч\n\n`;
          const body = rows.length ? rows.map((r, i) => `${i + 1}. <code>${escapeTg(r.ip)}</code> — ${r.accounts} акк.${r.banned ? `, забанено ${r.banned}` : ''}`).join('\n') : 'Пока нет данных о входах.';
          await this.show(ctx, head + body + '\n\nЗабанить всех с IP — в полной админке, раздел «Входы и IP».', { inline_keyboard: [[{ text: '🔄 Обновить', callback_data: 'ab:ip' }, { text: '⬅️ Назад', callback_data: 'ab:home' }]] }, true);
          break;
        }
        case 'nft': {
          if (!can(a.role, 'prizes.edit')) throw new Error('Нет права на призы');
          await this.setState(from.id, { step: 'nft_link' });
          await this.show(ctx, '💎 <b>NFT-призы</b>\n\nПришлите ссылку на NFT, например <code>https://t.me/nft/PlushPepe-1</code>. Фото, модель, фон и символ подтянутся сами.\n\nЧтобы NFT отправился победителю автоматически, он должен лежать на подарочном аккаунте.', { inline_keyboard: [this.back('ab:home', '❌ Отмена')] }, true);
          break;
        }
        case 'nfta': {
          if (!can(a.role, 'prizes.edit')) throw new Error('Нет права на призы');
          const link = await this.kv.get(NFT_DRAFT(from.id));
          if (!link) throw new Error('Ссылка устарела — пришлите её ещё раз');
          const w = arg === '5' ? 5 : 1;
          const prize = await this.nftPrizes.create(link, { weightPpm: w, premiumWeightPpm: w, stock: 1 });
          await this.kv.del(NFT_DRAFT(from.id));
          await this.setState(from.id, null);
          await this.audit.admin(a, 'nft.import', prize.id, { link: prize.nftUrl, weightPpm: w, premiumWeightPpm: w, via: 'bot' });
          await ctx.reply(`✅ ${escapeTg(prize.name)} добавлен в призы. Шанс ${w === 5 ? '0,0005%' : '0,0001%'} на обоих колёсах, остаток 1.`, { parse_mode: 'HTML' });
          break;
        }
        case 'gw':
          await this.giveawayList(ctx);
          break;
        case 'g':
          await this.giveawayCard(ctx, arg);
          break;
        case 'gf': // подвести итоги — подтверждение
          await this.show(ctx, 'Подвести итоги сейчас? Приём участников закроется, победители определятся сразу.', { inline_keyboard: [[{ text: '🏁 Да, подвести итоги', callback_data: `ab:gfy:${arg}` }], this.back(`ab:g:${arg}`, '⬅️ Отмена')] }, true);
          break;
        case 'gfy': {
          if (!can(a.role, 'giveaways.manage')) throw new Error('Нет права на розыгрыши');
          const r = await this.giveaways.finish(arg, a.telegramId);
          await ctx.answerCallbackQuery({ text: `Итоги подведены: победителей ${r.winners} из ${r.entries}`, show_alert: true });
          return this.giveawayCard(ctx, arg);
        }
        case 'ga': {
          if (!can(a.role, 'giveaways.manage')) throw new Error('Нет права на розыгрыши');
          const r = await this.giveaways.award(arg);
          await ctx.answerCallbackQuery({ text: `Выдано призов: ${r.awarded}${r.manual ? `, вручную: ${r.manual}` : ''}`, show_alert: true });
          return this.giveawayCard(ctx, arg);
        }
        case 'gp': {
          // Запасной путь: пост от имени бота в каналы, где он админ. Премиум-эмодзи там заменятся обычными.
          if (!can(a.role, 'giveaways.manage')) throw new Error('Нет права на розыгрыши');
          const g = await this.giveaways.load(arg);
          const chats = (await this.chats.list()).filter((c) => c.botStatus === 'administrator' && c.canPost).map((c) => (c.username ? `@${c.username}` : c.chatId));
          if (!chats.length) throw new Error('Бот пока не админ ни в одном канале');
          const res = await this.giveaways.postToChannels(arg, g.status === 'FINISHED' ? 'results' : 'announce', chats.slice(0, 10));
          await ctx.reply(res.map((r) => (r.ok ? `✅ ${r.chatId}${'customEmojiDropped' in r && r.customEmojiDropped ? ' (премиум-эмодзи заменены обычными)' : ''}` : `⚠️ ${r.chatId}: ${'error' in r ? r.error : ''}`)).join('\n'));
          break;
        }
        case 'gl': {
          const link = await this.messaging.appLink(`gw_${arg}`);
          await ctx.reply(`Ссылка на участие:\n${link}`, { link_preview_options: { is_disabled: true } });
          break;
        }
        case 'gwn':
          await this.kv.setJson(GW_DRAFT_KEY(from.id), emptyDraft(), GW_DRAFT_TTL_SEC);
          await this.setState(from.id, { step: 'gw_title' });
          await this.show(ctx, '🎁 <b>Новый розыгрыш · шаг 1 из 5</b>\n\nПришлите <b>название</b> — можно с премиум-эмодзи и жирным шрифтом.\n\nЧерновик хранится сутки. /cancel — отмена', { inline_keyboard: [this.back('ab:gw', '❌ Отмена')] }, true);
          break;
        case 'gwsk':
          await this.gwNftMenu(ctx, from.id, true);
          break;
        case 'gwns':
          await this.gwPrizeMenu(ctx, from.id, true);
          break;
        case 'gwnf':
          await this.setState(from.id, { step: 'gw_edit_nft', id: arg });
          await this.show(ctx, '💎 <b>NFT по ссылке</b>\n\nПришлите ссылку вида <code>https://t.me/nft/PlushPepe-1</code>. Анимация NFT заменит обложку розыгрыша.\n\n/cancel — отмена', { inline_keyboard: [this.back(`ab:g:${arg}`, '❌ Отмена')] }, true);
          break;
        case 'gwnr': {
          const g = await this.giveaways.load(arg);
          const input = this.inputOf(g);
          if (input.mediaUrl && (input.mediaUrl.startsWith('/uploads/nft/') || input.mediaUrl === g.nftPosterUrl)) {
            input.mediaUrl = null;
            input.mediaType = null;
          }
          Object.assign(input, { nftSlug: null, nftNumber: null, nftAttrsJson: null, nftLottieUrl: null, nftPosterUrl: null });
          await this.giveaways.update(arg, input, String(from.id));
          await ctx.answerCallbackQuery({ text: 'NFT убран из розыгрыша' }).catch(() => undefined);
          return this.giveawayCard(ctx, arg);
        }
        case 'gwp': {
          const d = await this.gwGet(from.id);
          const p = await this.prisma.prize.findUniqueOrThrow({ where: { id: arg } });
          Object.assign(d, { prizeId: p.id, prizeLabel: p.name, coins: 0, customName: null, customEmojiId: null });
          await this.gwSet(from.id, d);
          await this.gwWinnersMenu(ctx, from.id, true);
          break;
        }
        case 'gww': {
          const d = await this.gwGet(from.id);
          d.winners = Math.max(1, Math.min(10_000, Number(arg) || 1));
          await this.gwSet(from.id, d);
          await this.gwCondMenu(ctx, from.id, true);
          break;
        }
        case 'gwc': {
          const d = await this.gwGet(from.id);
          const c = (await this.gwChats())[Number(arg)];
          if (!c) throw new Error('Канал не найден, откройте шаг заново');
          d.channels = d.channels.some((x) => x.chatId === c.chatId) ? d.channels.filter((x) => x.chatId !== c.chatId) : [...d.channels, c].slice(0, 10);
          await this.gwSet(from.id, d);
          await this.gwCondMenu(ctx, from.id, true);
          break;
        }
        case 'gws': {
          const d = await this.gwGet(from.id);
          d.spins = Math.max(0, Math.min(100_000, Number(arg) || 0));
          await this.gwSet(from.id, d);
          await this.gwCondMenu(ctx, from.id, true);
          break;
        }
        case 'gwend':
          await this.gwEndMenu(ctx, from.id, true);
          break;
        case 'gwe': {
          const end = endFromDuration(arg);
          if (!end) throw new Error('Неизвестная длительность');
          await this.gwApplyEnd(ctx, from.id, end);
          break;
        }
        case 'gwk':
          return this.gwSave(ctx, from.id, a, false);
        case 'gwgo':
          return this.gwSave(ctx, from.id, a, true);
        case 'gwpub': {
          const r = await this.gwPublish(arg, a);
          await this.audit.admin(a, 'giveaways.publish', arg, { notified: r.notified, via: 'bot' }).catch(() => undefined);
          await ctx.answerCallbackQuery({ text: `Опубликовано. Уведомлено игроков: ${r.notified ?? 0}`, show_alert: true });
          return this.giveawayCard(ctx, arg);
        }
        case 'gwt':
          await this.setState(from.id, { step: 'gw_edit_text', id: arg });
          await this.show(ctx, '✏️ <b>Новый текст розыгрыша</b>\n\nПришлите текст так, как его увидят игроки (премиум-эмодзи сохранятся). Фото, видео или GIF с подписью заменят обложку.\n\n/cancel — отмена', { inline_keyboard: [this.back(`ab:g:${arg}`, '❌ Отмена')] }, true);
          break;
        case 'gwtm':
          await this.gwEndMenu(ctx, from.id, true, arg);
          break;
        case 'bc':
          if (!can(a.role, 'broadcasts.manage')) throw new Error('Нет права на рассылки');
          await this.setState(from.id, { step: 'bc_msg' });
          await this.show(ctx, '📣 <b>Новая рассылка</b>\n\nПришлите сообщение так, как оно должно выглядеть: текст, фото, видео или GIF — с любым оформлением, спойлерами, ссылками и премиум-эмодзи. Можно просто переслать готовый пост.\n\n/cancel — отмена', { inline_keyboard: [this.back('ab:home', '❌ Отмена')] }, true);
          break;
        case 'bb':
          return this.addButton(ctx, from.id, arg, data.split(':')[3]);
        case 'bt':
          return this.chooseTarget(ctx, from.id);
        case 'bs':
          return this.setTarget(ctx, from.id, arg, data.split(':')[3]);
        case 'bgo':
          return this.sendDraft(ctx, from.id, a);
        case 'gr':
          if (!can(a.role, 'users.balance')) throw new Error('Нет права на начисления');
          await this.setState(from.id, { step: 'grant' });
          await this.show(ctx, '💰 <b>Начисление</b>\n\nПришлите одной строкой, кому и сколько:\n<code>@username 5 прокрутов</code> — обычные крутки\n<code>@username 3 премиум</code> — премиум-крутки (шанс ×N)\n<code>123456789 50 звёзд</code>\n<code>@username 2 кепки</code> — или любая коллекция\n<code>всем 1 прокрут</code> · <code>всем 1 премиум</code>\n\nМинус — списание: <code>@username -10 звёзд</code>\n/cancel — отмена', { inline_keyboard: [this.back('ab:home', '❌ Отмена')] }, true);
          break;
        case 'gry':
          return this.grantAllConfirm(ctx, from.id, a);
        case 'wl':
          if (!can(a.role, 'content.edit')) throw new Error('Нет права на тексты');
          await this.setState(from.id, { step: 'welcome' });
          await this.welcomeMenu(ctx, true);
          break;
        case 'wsh':
          await this.previewWelcome(ctx);
          break;
        case 'wrm':
          await this.settings.update('welcome', { mediaUrl: '' }, String(from.id));
          await ctx.answerCallbackQuery({ text: 'Баннер убран' });
          return this.welcomeMenu(ctx, true);
        case 'wdf':
          await this.settings.setContent('welcome.text', DEFAULT_CONTENT['welcome.text'], String(from.id));
          await ctx.answerCallbackQuery({ text: 'Текст по умолчанию' });
          return this.previewWelcome(ctx);
        case 'sp':
          return this.supportList(ctx);
        case 'sr':
          await this.setState(from.id, { step: 'reply', ticketId: arg });
          await ctx.reply('✍️ Напишите ответ игроку одним сообщением. /cancel — отмена');
          break;
        case 'sc':
          await this.prisma.supportTicket.update({ where: { id: arg }, data: { status: 'CLOSED' } });
          await ctx.answerCallbackQuery({ text: 'Обращение закрыто' });
          return this.supportList(ctx);
      }
      await ctx.answerCallbackQuery().catch(() => undefined);
    } catch (err) {
      await ctx.answerCallbackQuery({ text: String((err as Error)?.message ?? err).slice(0, 190), show_alert: true }).catch(() => undefined);
    }
  }

  // ================================================================ Розыгрыши

  private async giveawayList(ctx: Context) {
    const rows = await this.prisma.giveaway.findMany({ where: { status: { in: ['ACTIVE', 'SCHEDULED', 'DRAFT', 'FINISHED'] } }, orderBy: [{ createdAt: 'desc' }], take: 10 });
    const kb: Kb = { inline_keyboard: rows.map((g) => [{ text: `${ICON[g.status] ?? ''} ${plain(g.title)} · ${g.entriesCount} уч.`.slice(0, 60), callback_data: `ab:g:${g.id}` }]) };
    const web = this.telegram.webAppUrl('/admin/#/giveaways');
    kb.inline_keyboard.push([{ text: '➕ Новый розыгрыш', callback_data: 'ab:gwn', style: 'success' }]);
    kb.inline_keyboard.push([web.startsWith('https://') ? { text: '🖥 Создать в полной админке', web_app: { url: web } } : { text: '🖥 Создать в полной админке', url: web }]);
    kb.inline_keyboard.push(this.back());
    await this.show(ctx, `🎁 <b>Розыгрыши</b>\n\n${rows.length ? 'Выберите розыгрыш:' : 'Розыгрышей пока нет.'}\n\n💡 Опубликовать в канал с премиум-эмодзи: в самом канале напишите <code>@${this.telegram.username} </code> и выберите розыгрыш из списка.`, kb, true);
  }

  private async giveawayCard(ctx: Context, id: string) {
    const g = await this.giveaways.load(id);
    const when = g.finishMode === 'DATE' && g.endsAt ? `итоги ${g.endsAt.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} МСК` : g.finishMode === 'PARTICIPANTS' ? `итоги при ${g.maxParticipants} участниках` : 'итоги вручную';
    const prizes = g.prizes.map((p) => `${p.placeTo > p.placeFrom ? `${p.placeFrom}–${p.placeTo}` : p.placeFrom}. ${prizeHtml(p.customName || p.prize?.name || `${p.coins} звёзд`, p.customEmojiId)}`).join('\n');
    const html = `${ICON[g.status] ?? ''} <b>${g.title}</b>\n\nУчастников: <b>${g.entriesCount}</b> · ${when}\n\n${prizes}`;
    const inline = (label: string): Btn => ({ text: label, switch_inline_query_chosen_chat: { query: `gw_${g.id}`, allow_channel_chats: true, allow_group_chats: true, allow_user_chats: true } });
    const kb: Kb = { inline_keyboard: [] };
    if (g.status === 'ACTIVE' || g.status === 'SCHEDULED') {
      kb.inline_keyboard.push([inline('📤 Опубликовать в канал (с премиум-эмодзи)')]);
      kb.inline_keyboard.push([{ text: '📢 Запасной вариант: от бота напрямую', callback_data: `ab:gp:${g.id}` }]);
      if (g.status === 'ACTIVE') kb.inline_keyboard.push([{ text: '🏁 Подвести итоги', callback_data: `ab:gf:${g.id}` }]);
    }
    if (g.status === 'FINISHED') kb.inline_keyboard.push([inline('📤 Итоги в канал (с премиум-эмодзи)')], [{ text: '📢 Итоги от бота напрямую', callback_data: `ab:gp:${g.id}` }], [{ text: '🎉 Выдать призы', callback_data: `ab:ga:${g.id}` }]);
    if (g.status === 'DRAFT') kb.inline_keyboard.push([{ text: '🚀 Опубликовать', callback_data: `ab:gwpub:${g.id}`, style: 'success' }]);
    if (g.status !== 'FINISHED' && g.status !== 'CANCELLED') kb.inline_keyboard.push([{ text: '✏️ Изменить текст', callback_data: `ab:gwt:${g.id}` }, { text: '⏰ Изменить время', callback_data: `ab:gwtm:${g.id}` }]);
    if (g.status !== 'FINISHED' && g.status !== 'CANCELLED') kb.inline_keyboard.push(g.nftSlug ? [{ text: '💎 Поменять NFT', callback_data: `ab:gwnf:${g.id}` }, { text: '🗑 Убрать NFT', callback_data: `ab:gwnr:${g.id}` }] : [{ text: '💎 NFT по ссылке', callback_data: `ab:gwnf:${g.id}` }]);
    if (g.status !== 'DRAFT') kb.inline_keyboard.push([{ text: '🔗 Ссылка на участие', callback_data: `ab:gl:${g.id}` }]);
    kb.inline_keyboard.push(this.back('ab:gw', '⬅️ К розыгрышам'));
    await this.show(ctx, html, kb, true);
  }

  // ================================================================ Мастер розыгрыша в боте

  private async gwGet(uid: number): Promise<GwDraft> {
    const d = await this.kv.getJson<GwDraft>(GW_DRAFT_KEY(uid));
    if (!d) throw new Error('Черновик устарел. Начните заново: «➕ Новый розыгрыш»');
    return d;
  }

  private gwSet(uid: number, d: GwDraft) {
    return this.kv.setJson(GW_DRAFT_KEY(uid), d, GW_DRAFT_TTL_SEC);
  }

  /** Каналы, где бот админ (условие подписки). Не больше 8, чтобы клавиатура была короткой. */
  private async gwChats(): Promise<GwChannel[]> {
    return (await this.chats.list())
      .filter((c) => c.botStatus === 'administrator')
      .map((c) => ({ chatId: c.username ? `@${c.username}` : c.chatId, title: (c.title || c.chatId).slice(0, 80), link: c.username ? `https://t.me/${c.username}` : null }))
      .filter((c) => /^(@[A-Za-z0-9_]{4,64}|-100\d{5,20})$/.test(c.chatId))
      .slice(0, 8);
  }

  /** Файл из сообщения админа → наше хранилище (S3 или /uploads), чтобы обложку видели Mini App и каналы. */
  private async fetchMedia(fileId: string): Promise<string> {
    const file = await this.telegram.raw.getFile({ file_id: fileId });
    if (!file.file_path) throw new Error('Telegram не отдал файл (больше 20 МБ?)');
    const ext = (file.file_path.split('.').pop() ?? '').toLowerCase();
    const type = ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm' } as Record<string, string>)[ext];
    if (!type) throw new Error(`формат .${ext} не поддерживается`);
    const res = await fetch(`https://api.telegram.org/file/bot${this.telegram.env.BOT_TOKEN}/${file.file_path}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`не удалось скачать файл: ${res.status}`);
    return this.storage.uploadMedia(Buffer.from(await res.arrayBuffer()), type, 'giveaways');
  }

  private gwWhen(iso: string | null) {
    return iso ? `${new Date(iso).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} МСК` : 'не выбрано';
  }

  /** Шаг NFT: ссылка t.me/nft/… → полная анимация MP4 вместо обложки. Можно пропустить. */
  private async gwNftMenu(ctx: Context, uid: number, edit: boolean) {
    await this.setState(uid, { step: 'gw_nft' });
    const kb: Kb = { inline_keyboard: [[{ text: 'Пропустить ➡️', callback_data: 'ab:gwns' }], this.back('ab:gw', '❌ Отмена')] };
    await this.show(ctx, '💎 <b>NFT по ссылке</b> (необязательно)\n\nПришлите ссылку на NFT, например <code>https://t.me/nft/PlushPepe-1</code>. Бот соберёт полную анимацию в хорошем качестве — она станет обложкой поста и уйдёт в канал как GIF. Загруженная обложка при этом заменится.', kb, edit);
  }

  /** Ссылка на NFT → анимация (или картинка, если анимацию собрать не вышло) и данные NFT. */
  private async gwRenderNft(ctx: Context, link: string) {
    const wait = await ctx.reply('⏳ Собираю анимацию NFT… обычно 10–60 секунд.');
    const r = await this.nftRender.render(link);
    const f = NftRenderService.giveawayFields(r);
    const attrs = parseJson<{ model?: { name: string } | null; backdrop?: { name: string } | null; symbol?: { name: string } | null }>(f.nftAttrsJson, {});
    const caption = escapeTg(nftCaption({ num: f.nftNumber ?? 0, ...attrs }));
    const gif = f.mediaType === 'GIF';
    await ctx.api.editMessageText(ctx.chat!.id, wait.message_id, gif ? '✅ Анимация готова.' : '⚠️ Анимацию собрать не удалось — будет картинка NFT.').catch(() => undefined);
    const sent = f.mediaUrl ? await this.messaging.send(ctx.chat!.id, { html: caption, mediaUrl: f.mediaUrl, mediaType: gif ? 'ANIMATION' : 'PHOTO', width: 720, height: 720 }) : null;
    return { f, gif, fileId: sent && sent.ok ? sent.fileId ?? null : null };
  }

  private async gwPrizeMenu(ctx: Context, uid: number, edit: boolean) {
    await this.setState(uid, { step: 'gw_prize' });
    const prizes = await this.prisma.prize.findMany({ where: { enabled: true, type: { in: ['REAL', 'VIRTUAL', 'NFT'] } }, orderBy: { sortOrder: 'asc' }, take: 12 });
    const rows: Btn[][] = [];
    for (let i = 0; i < prizes.length; i += 2) rows.push(prizes.slice(i, i + 2).map((p) => ({ text: p.name.slice(0, 30), callback_data: `ab:gwp:${p.id}` })).filter((b) => fitsCallback(b.callback_data)));
    rows.push(this.back('ab:gw', '❌ Отмена'));
    await this.show(ctx, '🏆 <b>Шаг 3 из 5 · приз</b>\n\nВыберите подарок кнопкой или напишите сообщением:\n<code>100</code> — 100 звёзд на баланс победителя\n<code>iPhone 15</code> — любой приз по названию (выдаёте вручную)\nПеред названием или числом можно поставить премиум-эмодзи.', { inline_keyboard: rows.filter((r) => r.length) }, edit);
  }

  private async gwWinnersMenu(ctx: Context, uid: number, edit: boolean) {
    await this.setState(uid, { step: 'gw_winners' });
    const d = await this.gwGet(uid);
    const prize = d.prizeLabel ?? (d.coins ? `${d.coins} звёзд` : d.customName ?? '—');
    const kb: Kb = { inline_keyboard: [[1, 3, 5, 10].map((n) => ({ text: String(n), callback_data: `ab:gww:${n}` })), this.back('ab:gw', '❌ Отмена')] };
    await this.show(ctx, `👥 <b>Шаг 3 из 5 · победители</b>\n\nПриз: <b>${prizeHtml(prize, d.customEmojiId)}</b>\nСколько будет победителей? Нажмите кнопку или напишите число.`, kb, edit);
  }

  private async gwCondMenu(ctx: Context, uid: number, edit: boolean) {
    const d = await this.gwGet(uid);
    await this.setState(uid, { step: 'gw_conds' });
    const chats = await this.gwChats();
    const on = new Set(d.channels.map((c) => c.chatId));
    const rows: Btn[][] = chats.map((c, i) => [{ text: `${on.has(c.chatId) ? '✅' : '⬜'} ${c.title}`.slice(0, 60), callback_data: `ab:gwc:${i}` }]);
    rows.push([0, 1, 5, 10].map((n) => ({ text: d.spins === n ? `• ${n} •` : String(n), callback_data: `ab:gws:${n}` })));
    rows.push([{ text: 'Дальше ➡️', callback_data: 'ab:gwend', style: 'primary' }]);
    rows.push(this.back('ab:gw', '❌ Отмена'));
    const html = `📋 <b>Шаг 4 из 5 · условия</b>\n\nОтметьте каналы, на которые нужно подписаться (бот должен быть там админом).${chats.length ? '' : '\n<i>Бот пока не админ ни в одном канале — подписку можно не требовать.</i>'}\n\nНижний ряд — сколько прокрутов колеса нужно сделать, чтобы участвовать (сейчас: <b>${d.spins}</b>).`;
    await this.show(ctx, html, { inline_keyboard: rows }, edit);
  }

  private async gwEndMenu(ctx: Context, uid: number, edit: boolean, editId?: string) {
    await this.setState(uid, editId ? { step: 'gw_edit_time', id: editId } : { step: 'gw_end' });
    const kb: Kb = { inline_keyboard: [Object.entries(DURATIONS).map(([code, d]) => ({ text: d.label, callback_data: `ab:gwe:${code}` })), this.back(editId ? `ab:g:${editId}` : 'ab:gw', '❌ Отмена')] };
    await this.show(ctx, `⏰ <b>${editId ? 'Новое время окончания' : 'Шаг 5 из 5 · когда подвести итоги'}</b>\n\nНажмите длительность или напишите дату и время по Москве, например <code>25.12 20:00</code>.`, kb, edit);
  }

  private async gwApplyEnd(ctx: Context, uid: number, end: Date) {
    if (end.getTime() <= Date.now() + 60_000) throw new Error('Это время уже прошло — выберите позже');
    const st = await this.getState(uid);
    if (st?.step === 'gw_edit_time') {
      const g = await this.giveaways.load(st.id);
      const input = this.inputOf(g);
      input.endsAt = end.toISOString();
      input.finishMode = 'DATE';
      await this.giveaways.update(st.id, input, String(uid));
      await this.setState(uid, null);
      await ctx.reply(`⏰ Итоги перенесены на ${this.gwWhen(input.endsAt)}.`);
      return this.giveawayCard(ctx, st.id);
    }
    const d = await this.gwGet(uid);
    d.endsAt = end.toISOString();
    await this.gwSet(uid, d);
    await this.gwPreview(ctx, uid);
  }

  /** Предпросмотр: сам пост (как увидят игроки) и сводка с кнопками «Сохранить черновик» / «Опубликовать». */
  private async gwPreview(ctx: Context, uid: number) {
    const d = await this.gwGet(uid);
    await this.setState(uid, { step: 'gw_preview' });
    const post = `<b>${d.title}</b>${d.html ? `\n\n${d.html}` : ''}`;
    const media = d.fileId ?? d.mediaUrl;
    // Медиа уходит всегда: длинный текст — отдельным сообщением после анимации, как и в канал.
    const withMedia = true;
    const isNft = Boolean(d.nftSlug);
    const r = await this.messaging.send(ctx.chat!.id, { html: post, shortCaption: `<b>${d.title}</b>`, ...(media && d.mediaKind ? { mediaUrl: media, mediaType: d.mediaKind } : {}), ...(isNft ? { width: 720, height: 720 } : {}) });
    if (!r.ok) await ctx.reply(`Не получилось показать пост: ${r.description}`);
    if (r.ok && r.fileId && isNft && !d.fileId) {
      d.fileId = r.fileId;
      await this.gwSet(uid, d);
    }
    const miss = missingFields(d);
    const prize = d.prizeLabel ?? (d.coins ? `${d.coins} звёзд` : d.customName ?? '—');
    const html = `👀 <b>Так пост увидят игроки</b> (сообщение выше)\n\n🏆 Приз: <b>${prizeHtml(prize, d.customEmojiId)}</b> × ${d.winners}\n📢 Подписка: ${d.channels.length ? d.channels.map((c) => escapeTg(c.title)).join(', ') : 'не нужна'}\n🎡 Мин. прокрутов: ${d.spins}\n⏰ Итоги: ${this.gwWhen(d.endsAt)}${media && !withMedia ? '\n\n⚠️ Текст длиннее 1024 символов — обложка не поместится, пост уйдёт текстом.' : ''}${miss.length ? `\n\n⚠️ Не хватает: ${miss.join(', ')}` : ''}`;
    const kb: Kb = { inline_keyboard: [[{ text: '💾 Сохранить черновик', callback_data: 'ab:gwk' }, { text: '🚀 Опубликовать', callback_data: 'ab:gwgo', style: 'success' }], [{ text: '⏰ Другое время', callback_data: 'ab:gwend' }, { text: '🔄 Заново', callback_data: 'ab:gwn' }], this.back('ab:gw', '❌ Отмена')] };
    await this.show(ctx, html, kb, false);
  }

  /** Создание через GiveawaysService.create (та же проверка, что в админке), затем по желанию — публикация. */
  private async gwSave(ctx: Context, uid: number, a: AdminPrincipal, publish: boolean) {
    const d = await this.gwGet(uid);
    const miss = missingFields(d);
    if (miss.length) throw new Error(`Не хватает: ${miss.join(', ')}`);
    const parsed = GiveawayInputSchema.safeParse(draftToInput(d));
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('; ').slice(0, 180));
    const g = d.editId ? await this.giveaways.update(d.editId, parsed.data, a.telegramId) : await this.giveaways.create(parsed.data, a.telegramId);
    await this.kv.del(GW_DRAFT_KEY(uid));
    await this.setState(uid, null);
    await this.audit.admin(a, 'giveaways.create', g.id, { via: 'bot' }).catch(() => undefined);
    let note = '💾 Черновик сохранён. Опубликовать можно из карточки ниже или в админке.';
    if (publish) {
      try {
        const r = await this.gwPublish(g.id, a);
        await this.audit.admin(a, 'giveaways.publish', g.id, { notified: r.notified, via: 'bot' }).catch(() => undefined);
        note = `🚀 Розыгрыш опубликован, уведомлено игроков: ${r.notified ?? 0}. В канал с премиум-эмодзи — кнопка «📤 Опубликовать в канал» ниже.`;
      } catch (err) {
        note = `💾 Черновик сохранён, но опубликовать не вышло: ${String((err as Error)?.message ?? err).slice(0, 200)}`;
      }
    }
    await ctx.answerCallbackQuery().catch(() => undefined);
    await ctx.reply(note);
    await this.giveawayCard(ctx, g.id);
  }

  /** Публикация с тем же уведомлением игроков, что и в админке. */
  private gwPublish(id: string, a: AdminPrincipal) {
    return this.giveaways.publish(id, a.telegramId, async (g) => {
      const full = await this.giveaways.load(g.id);
      return this.broadcasts.announceGiveaway(g, await this.giveaways.announceHtml(full), plain(g.title), a.telegramId);
    });
  }

  /** Текущий розыгрыш → GiveawayInput, чтобы изменить одно поле и сохранить через GiveawaysService.update. */
  private inputOf(g: Awaited<ReturnType<GiveawaysService['load']>>): GiveawayInput {
    return GiveawayInputSchema.parse({
      title: g.title,
      description: g.description,
      mediaUrl: g.mediaUrl,
      mediaType: g.mediaType,
      startsAt: g.startsAt?.toISOString() ?? null,
      endsAt: g.endsAt?.toISOString() ?? null,
      finishMode: g.finishMode,
      maxParticipants: g.maxParticipants,
      conditions: this.giveaways.conditionsOf(g),
      prizes: g.prizes.map((p) => ({ placeFrom: p.placeFrom, placeTo: p.placeTo, prizeId: p.prizeId, coins: p.coins, customName: p.customName, customEmojiId: p.customEmojiId })),
      autoAward: g.autoAward,
      recheckOnFinish: g.recheckOnFinish,
      pinned: g.pinned,
      notifyOnPublish: g.notifyOnPublish,
      postChatIds: parseJson<string[]>(g.postChatIds, []),
      postResults: g.postResults,
      // NFT по ссылке: без этих полей правка текста или времени стёрла бы анимацию и характеристики
      nftSlug: g.nftSlug ?? null,
      nftNumber: g.nftNumber ?? null,
      nftAttrsJson: g.nftAttrsJson ?? null,
      nftLottieUrl: g.nftLottieUrl ?? null,
      nftPosterUrl: g.nftPosterUrl ?? null,
    });
  }

  // ================================================================ Рассылка «перешли сообщение»

  private draftFrom(ctx: Context): Draft | null {
    const m = ctx.message as unknown as { text?: string; caption?: string; entities?: TgEntity[]; caption_entities?: TgEntity[]; photo?: { file_id: string }[]; video?: { file_id: string }; animation?: { file_id: string } };
    if (!m) return null;
    const text = m.text ?? m.caption ?? '';
    const html = entitiesToTgHtml(text, m.text ? m.entities : m.caption_entities);
    const mediaUrl = m.animation?.file_id ?? m.video?.file_id ?? m.photo?.[m.photo.length - 1]?.file_id ?? null;
    const mediaType = m.animation ? 'ANIMATION' : m.video ? 'VIDEO' : m.photo ? 'PHOTO' : null;
    if (!html && !mediaUrl) return null;
    return { html, mediaUrl, mediaType, buttons: [] };
  }

  private async preview(ctx: Context, d: Draft) {
    const kb = await this.broadcasts.keyboard({ id: 'preview', buttonsJson: JSON.stringify(d.buttons) }, null, true);
    const r = await this.messaging.send(ctx.chat!.id, { html: d.html, mediaUrl: d.mediaUrl, mediaType: d.mediaType, replyMarkup: kb });
    if (!r.ok) await ctx.reply(`Не получилось показать предпросмотр: ${r.description}`);
  }

  private async askButtons(ctx: Context, d: Draft) {
    await this.preview(ctx, d);
    const html = `👆 Так будет выглядеть сообщение.\n\n<b>Кнопки.</b> Пришлите строками:\n<code>Подписаться - https://t.me/channel</code>\nКаждая строка — ряд; несколько в ряд — через <code> | </code>.\nИли добавьте готовую:`;
    await this.show(ctx, html, {
      inline_keyboard: [
        [{ text: '🎡 «Крутить колесо»', callback_data: 'ab:bb:app' }, { text: '🎁 «Розыгрыши»', callback_data: 'ab:bb:gws' }],
        [{ text: '✅ «Проверить подписку» +1 прокрут', callback_data: 'ab:bb:chk' }],
        [{ text: d.buttons.length ? '➡️ Дальше' : '➡️ Без кнопок', callback_data: 'ab:bt' }],
        [{ text: '❌ Отмена', callback_data: 'ab:home' }],
      ],
    });
  }

  private parseButtons(text: string): Draft['buttons'] {
    const rows: Draft['buttons'] = [];
    for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const row = [];
      for (const part of line.split('|').map((p) => p.trim()).filter(Boolean)) {
        const m = /^(.{1,64}?)\s+[-—–]\s+(\S+)$/.exec(part);
        if (!m) throw new Error(`Не понял кнопку «${part}». Формат: Текст - https://ссылка`);
        const url = m[2].startsWith('@') ? `https://t.me/${m[2].slice(1)}` : m[2].startsWith('t.me/') ? `https://${m[2]}` : m[2];
        if (!/^https:\/\//.test(url)) throw new Error(`Ссылка должна начинаться с https:// — «${m[2]}»`);
        row.push({ text: m[1], url });
      }
      if (row.length) rows.push(row.slice(0, 4));
    }
    return rows.slice(0, 8);
  }

  private async addButton(ctx: Context, uid: number, kind: string, arg?: string) {
    const st = await this.getState(uid);
    if (!st || (st.step !== 'bc_btn' && st.step !== 'bc_target')) return ctx.answerCallbackQuery({ text: 'Начните рассылку заново', show_alert: true });
    const d = st.draft;
    if (kind === 'app') d.buttons.push([{ text: '🎡 Крутить колесо', webApp: true }]);
    if (kind === 'gws') d.buttons.push([{ text: '🎁 Розыгрыши', webApp: true, path: '/?tab=giveaways' }]);
    if (kind === 'chk') {
      const list = (await this.chats.list()).filter((c) => c.botStatus === 'administrator');
      if (!list.length) return ctx.answerCallbackQuery({ text: 'Бот пока не админ ни в одном канале', show_alert: true });
      if (arg === undefined) {
        await ctx.answerCallbackQuery();
        return this.show(ctx, 'На какой канал проверять подписку?', { inline_keyboard: [...list.slice(0, 10).map((c, i) => [{ text: c.title, callback_data: `ab:bb:chk:${i}` }]), [{ text: '⬅️ Назад', callback_data: 'ab:bb:none' }]] });
      }
      const c = list[Number(arg)];
      if (c) d.buttons.push([{ text: '✅ Проверить подписку', check: { chatId: c.username ? `@${c.username}` : c.chatId, spins: 1 } }]);
    }
    await this.setState(uid, { step: 'bc_btn', draft: d });
    await ctx.answerCallbackQuery({ text: kind === 'none' ? '' : 'Кнопка добавлена' }).catch(() => undefined);
    await this.askButtons(ctx, d);
  }

  private async chooseTarget(ctx: Context, uid: number) {
    const st = await this.getState(uid);
    if (!st || (st.step !== 'bc_btn' && st.step !== 'bc_target')) return ctx.answerCallbackQuery({ text: 'Начните рассылку заново', show_alert: true });
    await this.setState(uid, { step: 'bc_target', draft: st.draft });
    const users = await this.broadcasts.countSegment({ kind: 'ALL' });
    const list = (await this.chats.list()).filter((c) => c.botStatus === 'administrator' && c.canPost);
    const kb: Kb = {
      inline_keyboard: [
        [{ text: `👥 Всем в личку (${users})`, callback_data: 'ab:bs:dm' }],
        [{ text: '📢 В канал с премиум-эмодзи (через @бот)', callback_data: 'ab:bs:inl' }],
        ...list.slice(0, 8).map((c, i) => [{ text: `📢 ${c.title} (от бота)`, callback_data: `ab:bs:c:${i}` }]),
        [{ text: '❌ Отмена', callback_data: 'ab:home' }],
      ],
    };
    await ctx.answerCallbackQuery().catch(() => undefined);
    await this.show(ctx, '<b>Куда отправить?</b>\n\nВ личку — от бота всем игрокам. В канал «от бота» премиум-эмодзи заменятся обычными; вариант «через @бот» сохраняет их — пост публикуете вы сами в канале.', kb);
  }

  private async setTarget(ctx: Context, uid: number, kind: string, idx?: string) {
    const st = await this.getState(uid);
    if (!st || st.step !== 'bc_target') return ctx.answerCallbackQuery({ text: 'Начните рассылку заново', show_alert: true });
    const d = st.draft;
    if (kind === 'dm') d.target = { dm: true, chats: [] };
    else if (kind === 'inl') d.target = { dm: false, chats: [], inline: true };
    else {
      const c = (await this.chats.list()).filter((x) => x.botStatus === 'administrator' && x.canPost)[Number(idx)];
      if (!c) return ctx.answerCallbackQuery({ text: 'Канал не найден', show_alert: true });
      d.target = { dm: false, chats: [c.username ? `@${c.username}` : c.chatId] };
    }
    await this.setState(uid, { step: 'bc_target', draft: d });
    const where = d.target.inline ? 'сохранить для публикации через @бот' : d.target.dm ? `отправить всем в личку (${await this.broadcasts.countSegment({ kind: 'ALL' })})` : `опубликовать в ${d.target.chats[0]}`;
    await ctx.answerCallbackQuery().catch(() => undefined);
    await this.show(ctx, `Точно ${where}?`, { inline_keyboard: [[{ text: '✅ Да, отправить', callback_data: 'ab:bgo' }], [{ text: '⬅️ Выбрать другое', callback_data: 'ab:bt' }, { text: '❌ Отмена', callback_data: 'ab:home' }]] });
  }

  private async sendDraft(ctx: Context, uid: number, a: AdminPrincipal) {
    const st = await this.getState(uid);
    if (!st || st.step !== 'bc_target' || !st.draft.target) return ctx.answerCallbackQuery({ text: 'Начните рассылку заново', show_alert: true });
    const d = st.draft;
    const b: Broadcast = await this.prisma.broadcast.create({
      data: {
        title: `Из бота: ${plain(d.html).slice(0, 60) || 'медиа'}`,
        text: d.html,
        parseMode: 'HTML',
        mediaUrl: d.mediaUrl,
        mediaType: d.mediaType,
        buttonsJson: JSON.stringify(d.buttons),
        segmentJson: JSON.stringify({ kind: 'ALL' }),
        sendDm: d.target!.dm,
        targetChatsJson: JSON.stringify(d.target!.chats),
        isTemplate: Boolean(d.target!.inline),
        createdBy: a.telegramId,
      },
    });
    await this.setState(uid, null);
    await this.audit.admin(a, 'broadcasts.bot', b.id, d.target);
    await ctx.answerCallbackQuery().catch(() => undefined);
    if (d.target!.inline) {
      await this.show(ctx, '✅ Сохранено. Нажмите кнопку и выберите канал — пост уйдёт с премиум-эмодзи и кнопками.', {
        inline_keyboard: [[{ text: '📤 Опубликовать в канал', switch_inline_query_chosen_chat: { query: `bc_${b.id}`, allow_channel_chats: true, allow_group_chats: true, allow_user_chats: true } }], this.back('ab:home', '🏠 В меню')],
      });
      return;
    }
    const started = await this.broadcasts.start(b.id);
    const posts = parseJson<{ chatId: string; ok: boolean; error?: string }[]>((await this.prisma.broadcast.findUnique({ where: { id: b.id } }))?.postsJson, []);
    const res = d.target!.dm ? `🚀 Рассылка запущена: ${started.total} получателей.` : posts.map((p) => (p.ok ? `✅ Опубликовано в ${p.chatId}` : `⚠️ ${p.chatId}: ${p.error}`)).join('\n');
    await this.home(ctx, false, res);
  }

  // ================================================================ Шаги мастеров

  private async onStep(ctx: Context, st: State) {
    const uid = ctx.from!.id;
    const text = (ctx.message as { text?: string } | undefined)?.text?.trim() ?? '';
    try {
      if (st.step === 'bc_msg') {
        const d = this.draftFrom(ctx);
        if (!d) return void (await ctx.reply('Пришлите текст, фото, видео или GIF.'));
        await this.rememberEmoji(d.html, uid);
        await this.setState(uid, { step: 'bc_btn', draft: d });
        return void (await this.askButtons(ctx, d));
      }
      if (st.step === 'bc_btn' || st.step === 'bc_target') {
        if (!text) return void (await ctx.reply('Пришлите кнопки текстом или нажмите «Дальше».'));
        const d = st.draft;
        d.buttons.push(...this.parseButtons(text));
        await this.setState(uid, { step: 'bc_btn', draft: d });
        return void (await this.askButtons(ctx, d));
      }
      if (st.step === 'nft_link') {
        if (!text) return void (await ctx.reply('Пришлите ссылку на NFT текстом, например https://t.me/nft/PlushPepe-1'));
        const nft = await this.nftPrizes.preview(text);
        const attr = (label: string, x: { name: string; rarity: number | null } | null) => (x ? `\n${label}: <b>${escapeTg(x.name)}</b>${x.rarity != null ? ` · ${String(x.rarity).replace('.', ',')}%` : ''}` : '');
        const caption = `💎 <b>${escapeTg(nft.title)} #${nft.num}</b>${attr('Модель', nft.model)}${attr('Фон', nft.backdrop)}${attr('Символ', nft.symbol)}${nft.issued ? `\nВыпущено: ${escapeTg(nft.issued)}` : ''}`;
        if (nft.existingPrizeId) {
          await this.setState(uid, null);
          return void (await ctx.reply(`${caption}\n\n⚠️ Этот NFT уже есть в призах.`, { parse_mode: 'HTML' }));
        }
        await this.kv.set(NFT_DRAFT(uid), text, 1800);
        const kb = { inline_keyboard: [[{ text: 'Добавить (шанс 0,0001%)', callback_data: 'ab:nfta:1' }, { text: 'Добавить (0,0005%)', callback_data: 'ab:nfta:5' }], [{ text: '❌ Отмена', callback_data: 'ab:home' }]] };
        await ctx.replyWithPhoto(nft.imageUrl, { caption, parse_mode: 'HTML', reply_markup: kb }).catch(() => ctx.reply(caption, { parse_mode: 'HTML', reply_markup: kb }));
        return;
      }
      if (st.step === 'gw_title') {
        const m = ctx.message as { text?: string; entities?: TgEntity[] } | undefined;
        if (!m?.text) return void (await ctx.reply('Название — текстом.'));
        const html = entitiesToTgHtml(m.text, m.entities).replace(/\n+/g, ' ').trim();
        const len = plain(html).trim().length;
        if (len < 2) return void (await ctx.reply('Введите название розыгрыша.'));
        const d = await this.gwGet(uid);
        d.title = html;
        await this.gwSet(uid, d);
        await this.rememberEmoji(html, uid);
        await this.setState(uid, { step: 'gw_text' });
        return void (await this.show(ctx, '📝 <b>Шаг 2 из 5 · пост</b>\n\nПришлите текст розыгрыша так, как его увидят игроки: оформление, ссылки, спойлеры и премиум-эмодзи сохранятся. Можно фото, видео или GIF с подписью — это будет обложка.', { inline_keyboard: [[{ text: 'Без текста ➡️', callback_data: 'ab:gwsk' }], this.back('ab:gw', '❌ Отмена')] }));
      }
      if (st.step === 'gw_text' || st.step === 'gw_edit_text') {
        const m = this.draftFrom(ctx);
        if (!m) return void (await ctx.reply('Пришлите текст, фото, видео или GIF.'));
        await this.rememberEmoji(m.html, uid);
        let stored: string | null = null;
        if (m.mediaUrl) {
          stored = await this.fetchMedia(m.mediaUrl).catch(async (err) => {
            await ctx.reply(`⚠️ Обложку сохранить не удалось (${String((err as Error)?.message ?? err).slice(0, 120)}). Пост будет без неё.`);
            return null;
          });
        }
        if (st.step === 'gw_edit_text') {
          const g = await this.giveaways.load(st.id);
          const input = this.inputOf(g);
          input.description = m.html;
          if (stored) {
            input.mediaUrl = stored;
            input.mediaType = giveawayMediaType(m.mediaType);
          }
          await this.giveaways.update(st.id, input, String(uid));
          await this.setState(uid, null);
          await ctx.reply('✅ Текст обновлён. Он уже виден в Mini App.');
          return void (await this.giveawayCard(ctx, st.id));
        }
        const d = await this.gwGet(uid);
        d.html = m.html;
        d.fileId = stored ? m.mediaUrl : null;
        d.mediaUrl = stored;
        d.mediaKind = stored ? m.mediaType : null;
        await this.gwSet(uid, d);
        return void (await this.gwNftMenu(ctx, uid, false));
      }
      if (st.step === 'gw_nft' || st.step === 'gw_edit_nft') {
        if (!parseNftLink(text)) return void (await ctx.reply('Это не похоже на ссылку NFT. Пример: https://t.me/nft/PlushPepe-1'));
        const { f, gif, fileId } = await this.gwRenderNft(ctx, text);
        const nft = { nftSlug: f.nftSlug, nftNumber: f.nftNumber, nftAttrsJson: f.nftAttrsJson, nftLottieUrl: f.nftLottieUrl, nftPosterUrl: f.nftPosterUrl };
        if (st.step === 'gw_edit_nft') {
          const g = await this.giveaways.load(st.id);
          const input = this.inputOf(g);
          Object.assign(input, nft, { mediaUrl: f.mediaUrl, mediaType: f.mediaType });
          await this.giveaways.update(st.id, input, String(uid));
          await this.setState(uid, null);
          await ctx.reply('✅ NFT в розыгрыше обновлён. Обложка заменена анимацией.');
          return void (await this.giveawayCard(ctx, st.id));
        }
        const d = await this.gwGet(uid);
        Object.assign(d, nft, { mediaUrl: f.mediaUrl, mediaKind: gif ? 'ANIMATION' : 'PHOTO', fileId });
        await this.gwSet(uid, d);
        await ctx.reply('💎 NFT добавлен — эта анимация заменила обложку поста.');
        return void (await this.gwPrizeMenu(ctx, uid, false));
      }
      if (st.step === 'gw_prize') {
        if (!text) return void (await ctx.reply('Нажмите подарок кнопкой или напишите число звёзд / название приза.'));
        const d = await this.gwGet(uid);
        const message = ctx.message as { text: string; entities?: TgEntity[] };
        const { label, customEmojiId } = parsePrizeText(message.text, message.entities);
        d.customEmojiId = customEmojiId;
        if (/^\d{1,7}$/.test(label)) {
          const n = Number(label);
          if (n < 1 || n > 1_000_000) return void (await ctx.reply('Звёзд: от 1 до 1 000 000.'));
          Object.assign(d, { prizeId: null, coins: n, customName: null, prizeLabel: `${n} звёзд` });
        } else {
          Object.assign(d, { prizeId: null, coins: 0, customName: label, prizeLabel: label });
        }
        await this.gwSet(uid, d);
        return void (await this.gwWinnersMenu(ctx, uid, false));
      }
      if (st.step === 'gw_winners') {
        const n = Number(text);
        if (!Number.isInteger(n) || n < 1 || n > 10_000) return void (await ctx.reply('Число победителей: от 1 до 10 000.'));
        const d = await this.gwGet(uid);
        d.winners = n;
        await this.gwSet(uid, d);
        return void (await this.gwCondMenu(ctx, uid, false));
      }
      if (st.step === 'gw_end' || st.step === 'gw_edit_time') {
        const end = parseEndInput(text);
        if (!end) return void (await ctx.reply('Не понял дату. Пример: 25.12 20:00 (время московское).'));
        return void (await this.gwApplyEnd(ctx, uid, end));
      }
      if (st.step === 'gw_conds' || st.step === 'gw_preview') return void (await ctx.reply('Нажмите кнопку под сообщением выше. /cancel — отмена.'));
      if (st.step === 'grant') return void (await this.grant(ctx, text));
      if (st.step === 'welcome') return void (await this.onWelcomeStep(ctx));
      if (st.step === 'reply') {
        if (!text) return void (await ctx.reply('Ответ — текстом.'));
        const t = await this.prisma.supportTicket.findUniqueOrThrow({ where: { id: st.ticketId }, include: { user: true } });
        const res = await this.telegram.send(t.user.chatId ?? t.user.telegramId, fill(await this.settings.text('bot.supportReply'), { reply: text }));
        await this.prisma.supportTicket.update({ where: { id: t.id }, data: { adminReply: text, repliedBy: String(uid), repliedAt: new Date(), status: 'ANSWERED' } });
        await this.setState(uid, null);
        return void (await this.home(ctx, false, res.ok ? '✅ Ответ отправлен игроку.' : `⚠️ Не доставлено: ${res.description}`));
      }
    } catch (err) {
      await ctx.reply(`⚠️ ${String((err as Error)?.message ?? err).slice(0, 300)}`);
    }
  }

  /**
   * «@user 5 прокрутов», «всем 2 премиум», «123 50 звёзд», «@user 3 кепки».
   * Слова: прокрут/обычн — обычные крутки, прем — премиум-крутки, звезд — звёзды, название коллекции — коллекция.
   */
  private async parseGrant(text: string): Promise<Grant> {
    const m = /^(всем|@?[A-Za-z0-9_]{3,40})\s+(-?\d{1,6})\s*(.*)$/i.exec(text.trim());
    if (!m) throw new Error('Не понял. Пример: @username 5 прокрутов или всем 1 премиум');
    const n = Number(m[2]);
    const what = (m[3] || 'прокрут').toLowerCase().trim();
    const g: Grant = { who: m[1], coins: 0, spins: 0, premium: 0, col: null };
    if (/^прем/.test(what)) g.premium = n;
    else if (/^(зв[её]зд|звезды)/.test(what)) g.coins = n;
    else if (/^(прокрут|спин|кру|обычн)/.test(what)) g.spins = n;
    else {
      const cols = await this.prisma.collectible.findMany();
      const c = cols.find((x) => x.name.toLowerCase().slice(0, 3) === what.slice(0, 3)) ?? (what.startsWith('кеп') ? cols.find((x) => x.id === 'caps') : undefined);
      if (!c) throw new Error(`Не понял «${what}». Можно: прокрутов, премиум, звёзд${cols.length ? `, ${cols.map((x) => x.name.toLowerCase()).join(', ')}` : ''}`);
      g.col = { id: c.id, name: c.name, count: n };
    }
    return g;
  }

  private async grant(ctx: Context, text: string) {
    const a = await this.admin(ctx.from!.id, 'users.balance');
    if (!a) throw new Error('Нет права на начисления');
    const g = await this.parseGrant(text);
    if (g.who.toLowerCase() === 'всем') {
      await this.setState(ctx.from!.id, { step: 'grant_all', grant: g });
      const total = await this.prisma.user.count();
      return void (await this.show(ctx, `Начислить <b>всем ${total}</b> игрокам: ${this.describe(g)}?`, { inline_keyboard: [[{ text: '✅ Да, начислить всем', callback_data: 'ab:gry', style: 'success' } as Btn], [{ text: '❌ Отмена', callback_data: 'ab:home' }]] }));
    }
    const u = await this.prisma.user.findFirst({ where: /^\d+$/.test(g.who) ? { telegramId: g.who } : { username: g.who.replace(/^@/, '') } });
    if (!u) throw new Error(`Игрок ${g.who} не найден (он должен хотя бы раз открыть бота)`);
    if (u.coins + g.coins < 0 || u.spinsBalance + g.spins < 0 || u.paidSpins + g.premium < 0) throw new Error('Баланс не может стать отрицательным');
    if (g.coins || g.spins || g.premium) await this.prisma.user.update({ where: { id: u.id }, data: { coins: { increment: g.coins }, spinsBalance: { increment: g.spins }, paidSpins: { increment: g.premium } } });
    if (g.col && !(await this.collectibles.grant({ id: u.id }, g.col.id, g.col.count))) throw new Error('Баланс коллекции не может стать отрицательным');
    await this.audit.admin(a, 'users.balance.bot', u.id, g);
    await this.setState(ctx.from!.id, null);
    await this.home(ctx, false, `✅ ${u.username ? `@${u.username}` : u.telegramId}: ${this.describe(g)}`);
  }

  private describe(g: Grant) {
    const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
    return [g.spins ? `${sign(g.spins)} обычн. круток` : '', g.premium ? `${sign(g.premium)} премиум-круток` : '', g.coins ? `${sign(g.coins)} звёзд` : '', g.col ? `${sign(g.col.count)} ${g.col.name.toLowerCase()}` : ''].filter(Boolean).join(', ');
  }

  private async grantAllConfirm(ctx: Context, uid: number, a: AdminPrincipal) {
    const st = await this.getState(uid);
    if (!st || st.step !== 'grant_all') return ctx.answerCallbackQuery({ text: 'Начните заново', show_alert: true });
    if (!can(a.role, 'users.balance')) return ctx.answerCallbackQuery({ text: 'Нет права', show_alert: true });
    const g = st.grant;
    let count = 0;
    if (g.coins || g.spins || g.premium) {
      const where = { AND: [g.coins < 0 ? { coins: { gte: -g.coins } } : {}, g.spins < 0 ? { spinsBalance: { gte: -g.spins } } : {}, g.premium < 0 ? { paidSpins: { gte: -g.premium } } : {}] };
      count = (await this.prisma.user.updateMany({ where, data: { coins: { increment: g.coins }, spinsBalance: { increment: g.spins }, paidSpins: { increment: g.premium } } })).count;
    }
    if (g.col) count = Math.max(count, await this.collectibles.grant({}, g.col.id, g.col.count));
    await this.audit.admin(a, 'users.grant.bot', 'ALL', { ...g, count });
    await this.setState(uid, null);
    await ctx.answerCallbackQuery().catch(() => undefined);
    await this.home(ctx, true, `✅ Начислено ${count} игрокам: ${this.describe(g)}`);
  }

  // ================================================================ Приветствие

  private async welcomeMenu(ctx: Context, edit: boolean) {
    const w = await this.settings.get('welcome');
    const html = `👋 <b>Приветствие</b>\n\nЭто сообщение игрок получает после проверки и на /start.\n\n• Пришлите <b>фото, GIF или видео</b> — оно станет баннером.\n• Пришлите <b>текст</b> с любым оформлением и премиум-эмодзи — он станет текстом приветствия.\n\nПодстановки: <code>{name}</code> <code>{friends}</code> <code>{chance}</code> <code>{streak}</code> <code>{spins}</code> <code>{premium}</code>\n\nБаннер: ${w.mediaUrl ? 'есть' : 'нет'}`;
    await this.show(ctx, html, {
      inline_keyboard: [
        [{ text: '👀 Показать, как видит игрок', callback_data: 'ab:wsh' }],
        ...(w.mediaUrl ? [[{ text: '🗑 Убрать баннер', callback_data: 'ab:wrm' } as Btn]] : []),
        [{ text: '🔄 Текст по умолчанию', callback_data: 'ab:wdf' }],
        this.back(),
      ],
    }, edit);
  }

  private async onWelcomeStep(ctx: Context) {
    const m = ctx.message as unknown as { text?: string; caption?: string; entities?: TgEntity[]; caption_entities?: TgEntity[]; photo?: { file_id: string }[]; video?: { file_id: string }; animation?: { file_id: string } };
    const uid = String(ctx.from!.id);
    const media = m.animation?.file_id ?? m.video?.file_id ?? m.photo?.[m.photo.length - 1]?.file_id;
    const done: string[] = [];
    if (media) {
      await this.settings.update('welcome', { mediaUrl: media, mediaType: m.animation ? 'ANIMATION' : m.video ? 'VIDEO' : 'PHOTO' }, uid);
      done.push('баннер обновлён');
    }
    const text = m.text ?? m.caption;
    if (text && !(media && !m.caption)) {
      const html = entitiesToTgHtml(text, m.text ? m.entities : m.caption_entities);
      await this.rememberEmoji(html, uid);
      await this.settings.setContent('welcome.text', html, uid);
      done.push('текст обновлён');
    }
    if (!done.length) return void (await ctx.reply('Пришлите фото/GIF/видео для баннера или текст приветствия.'));
    await this.audit.admin({ telegramId: uid, role: 'ADMIN' }, 'welcome.bot', null, { done });
    await ctx.reply(`✅ ${done.join(', ')}. Ниже — как увидит игрок:`);
    await this.previewWelcome(ctx);
  }

  private async previewWelcome(ctx: Context) {
    const user = await this.prisma.user.findUnique({ where: { telegramId: String(ctx.from!.id) } });
    if (!user) return void (await ctx.reply('Сначала напишите боту /start со своего аккаунта.'));
    await this.welcome.send(ctx.chat!.id, user);
  }

  // ================================================================ Поддержка

  private async supportList(ctx: Context) {
    const rows = await this.prisma.supportTicket.findMany({ where: { status: 'OPEN' }, include: { user: true }, orderBy: { createdAt: 'desc' }, take: 5 });
    const html = rows.length
      ? `💬 <b>Новые обращения</b>\n\n${rows.map((t, i) => `<b>${i + 1}. ${escapeTg(t.subject)}</b> — ${escapeTg(t.user.username ? `@${t.user.username}` : t.user.telegramId)}\n${escapeTg(t.message.slice(0, 200))}`).join('\n\n')}`
      : '💬 Новых обращений нет.';
    const kb: Kb = { inline_keyboard: [...rows.map((t, i) => [{ text: `✍️ Ответить ${i + 1}`, callback_data: `ab:sr:${t.id}` }, { text: `✔ Закрыть ${i + 1}`, callback_data: `ab:sc:${t.id}` }]), this.back()] };
    await this.show(ctx, html, kb, true);
  }

  // ================================================================ Инлайн: @бот в канале → пост с кнопками

  private async onInline(ctx: Context) {
    const q = ctx.inlineQuery!;
    const a = await this.admin(q.from.id);
    if (!a) return ctx.answerInlineQuery([], { cache_time: 300, is_personal: true });
    const query = q.query.trim();
    const gwId = /^gw_([A-Za-z0-9]{8,40})$/.exec(query)?.[1];
    const bcId = /^bc_([A-Za-z0-9]{8,40})$/.exec(query)?.[1];
    const results: Record<string, unknown>[] = [];
    if (!bcId) {
      const list = await this.prisma.giveaway.findMany({
        where: gwId ? { id: gwId } : { status: { in: ['ACTIVE', 'SCHEDULED', 'FINISHED'] } },
        include: { prizes: { include: { prize: true }, orderBy: { placeFrom: 'asc' } } },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });
      for (const g of list.filter((x) => !query || gwId || plain(x.title).toLowerCase().includes(query.toLowerCase())).slice(0, 15)) {
        // ID админа: если file_id анимации NFT ещё нет, бот один раз загрузит её в личку и запомнит.
        // Только для конкретного gw_<id>: в общем списке не грузим по анимации на каждый розыгрыш.
        const adminChat = gwId ? q.from.id : undefined;
        if (g.status === 'FINISHED') results.push(await this.giveawayResult(g, 'results', adminChat));
        else results.push(await this.giveawayResult(g, 'announce', adminChat));
      }
    }
    if (!gwId) {
      const bcs = await this.prisma.broadcast.findMany({ where: bcId ? { id: bcId } : { parseMode: 'HTML' }, orderBy: { createdAt: 'desc' }, take: bcId ? 1 : 8 });
      for (const b of bcs.filter((x) => !query || bcId || x.title.toLowerCase().includes(query.toLowerCase()))) results.push(await this.broadcastResult(b));
    }
    const answer = (custom: boolean) =>
      this.telegram.raw.answerInlineQuery({
        inline_query_id: q.id,
        results: (custom ? results : results.map((r) => stripEmoji(r))) as never,
        cache_time: 0,
        is_personal: true,
      });
    try {
      await answer(true);
    } catch (err) {
      const d = TelegramService.describe(err);
      this.logger.warn({ msg: 'answerInlineQuery failed, retry without custom emoji', error: d.description });
      await answer(false).catch((e) => this.logger.error({ msg: 'answerInlineQuery failed', error: TelegramService.describe(e).description }));
    }
  }

  private mediaResult(id: string, title: string, description: string, html: string, mediaUrl: string | null, mediaType: string | null, reply_markup: unknown, thumb?: string, nft?: { fileId: string | null; shortCaption: string }): Record<string, unknown> {
    // NFT: полная анимация MP4 по file_id как InlineQueryResultCachedMpeg4Gif — в канале автоплей GIF с премиум-эмодзи.
    if (nft?.fileId) {
      const cap = tgTextLength(html) <= 1024 ? html : splitTgHtml(nft.shortCaption, 1024)[0]!;
      return { type: 'mpeg4_gif', id, mpeg4_file_id: nft.fileId, title, caption: cap, parse_mode: 'HTML', reply_markup };
    }
    const abs = mediaUrl && !/^[A-Za-z0-9_-]{20,}$/.test(mediaUrl) ? this.messaging.mediaUrl(mediaUrl) : null;
    const fileId = mediaUrl && /^[A-Za-z0-9_-]{20,}$/.test(mediaUrl) ? mediaUrl : null;
    const fits = tgTextLength(html) <= 1024;
    const caption = { caption: html, parse_mode: 'HTML', reply_markup, title, description };
    if (fits && fileId && mediaType === 'PHOTO') return { type: 'photo', id, photo_file_id: fileId, ...caption };
    if (fits && fileId && mediaType === 'ANIMATION') return { type: 'gif', id, gif_file_id: fileId, ...caption };
    if (fits && fileId && mediaType === 'VIDEO') return { type: 'video', id, video_file_id: fileId, ...caption };
    if (fits && abs?.startsWith('https://') && mediaType === 'PHOTO') return { type: 'photo', id, photo_url: abs, thumbnail_url: abs, ...caption };
    if (fits && abs?.startsWith('https://') && mediaType === 'ANIMATION') return { type: 'gif', id, gif_url: abs, thumbnail_url: abs, ...caption };
    const articleHtml = tgTextLength(html) > 4096
      ? `${splitTgHtml(html, 3900)[0]}\n\nПолный текст розыгрыша — по кнопке ниже.`
      : html;
    return {
      type: 'article',
      id,
      title,
      description,
      input_message_content: { message_text: articleHtml, parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
      reply_markup,
      ...(thumb?.startsWith('https://') ? { thumbnail_url: thumb } : {}),
    };
  }

  /** file_id анимации NFT: сохранённый, иначе один раз загружаем в личку админа и запоминаем. */
  private async nftFileId(g: Awaited<ReturnType<GiveawaysService['load']>>, adminChatId?: number): Promise<string | null> {
    if (!g.nftSlug || g.mediaType !== 'GIF' || !g.mediaUrl) return null;
    if (g.tgFileId) return g.tgFileId;
    if (!adminChatId) return null;
    const r = await this.messaging.send(adminChatId, { html: `💎 ${escapeTg(plain(g.title))} — анимация для публикации`, mediaUrl: g.mediaUrl, mediaType: 'ANIMATION', width: 720, height: 720, silent: true });
    if (!r.ok || !r.fileId) return null;
    await this.prisma.giveaway.update({ where: { id: g.id }, data: { tgFileId: r.fileId } });
    return r.fileId;
  }

  private async giveawayResult(g: Awaited<ReturnType<GiveawaysService['load']>>, kind: 'announce' | 'results', adminChatId?: number) {
    const html = kind === 'announce' ? await this.giveaways.announceHtml(g) : await this.giveaways.resultsHtml(g);
    const nftId = await this.nftFileId(g, adminChatId).catch(() => null);
    if (nftId) {
      const button = await this.settings.text(kind === 'announce' ? 'gw.post.button' : 'gw.results.button');
      const reply_markup = { inline_keyboard: [[{ text: button, url: await this.messaging.appLink(`gw_${g.id}`), style: kind === 'announce' ? 'success' : 'primary' }]] };
      return this.mediaResult(`gw:${g.id}:${kind}`, `${kind === 'announce' ? '🎁' : '🏁'} ${plain(g.title)}`.slice(0, 64), kind === 'announce' ? 'Анонс с анимацией NFT' : 'Итоги с анимацией NFT', html, g.mediaUrl, 'ANIMATION', reply_markup, undefined, { fileId: nftId, shortCaption: `<b>${g.title}</b>` });
    }
    const button = await this.settings.text(kind === 'announce' ? 'gw.post.button' : 'gw.results.button');
    const reply_markup = { inline_keyboard: [[{ text: button, url: await this.messaging.appLink(`gw_${g.id}`), style: kind === 'announce' ? 'success' : 'primary' }]] };
    const thumb = g.prizes[0]?.prize?.imageUrl ? this.telegram.webAppUrl(g.prizes[0].prize.imageUrl) : undefined;
    const mediaType = g.mediaType === 'GIF' ? 'ANIMATION' : g.mediaType === 'VIDEO' ? 'VIDEO' : g.mediaUrl ? 'PHOTO' : null;
    return this.mediaResult(`gw:${g.id}:${kind}`, `${kind === 'announce' ? '🎁' : '🏁'} ${plain(g.title)}`.slice(0, 64), kind === 'announce' ? `Анонс · ${g.entriesCount} участников` : 'Итоги розыгрыша', html, kind === 'announce' ? g.mediaUrl : null, mediaType, reply_markup, thumb);
  }

  private async broadcastResult(b: Broadcast) {
    const reply_markup = await this.broadcasts.keyboard(b, null, true);
    return this.mediaResult(`bc:${b.id}`, `📣 ${b.title}`.slice(0, 64), plain(b.text).slice(0, 80) || 'Медиа', sanitizeTgHtml(b.text), b.mediaUrl, b.mediaType, reply_markup);
  }
}

/** Тот же результат инлайна, но с обычными эмодзи вместо премиум (запасной вариант). */
function stripEmoji(r: Record<string, unknown>): Record<string, unknown> {
  const out = { ...r };
  if (typeof out.caption === 'string') out.caption = sanitizeTgHtml(out.caption, { customEmoji: false });
  if (out.reply_markup) out.reply_markup = stripButtonIcons(out.reply_markup);
  const imc = out.input_message_content as { message_text?: string } | undefined;
  if (imc?.message_text) out.input_message_content = { ...imc, message_text: sanitizeTgHtml(imc.message_text, { customEmoji: false }) };
  return out;
}
