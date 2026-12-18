import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from '../telegram/telegram.service';
import { SettingsService } from '../settings/settings.service';
import { EventsService } from '../common/events.service';
import { KvService } from '../common/kv.service';
import { fill } from '../common/util';
import { loadEnv } from '../config/env';
import { can, type Permission } from '@fw/shared';
import { resolveAdmin } from '../admin/admin-auth';

/** Уведомления пользователям (вывод, платежи) и алерты админам через бота. */
@Injectable()
export class NotifyService implements OnModuleInit {
  private readonly logger = new Logger(NotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly kv: KvService,
  ) {}

  onModuleInit() {
    this.events.on('withdrawal.updated', (e) => this.onWithdrawal(e.withdrawalId, e.status));
    this.events.on('alert', (e) => this.alertAdmins(e.kind, e.text));
    this.events.on('support.created', (e) => this.onSupportTicket(e.ticketId));
  }

  async toUser(chatId: string, text: string, withApp = false) {
    const res = await this.telegram.send(chatId, text, withApp ? { reply_markup: this.telegram.openAppKeyboard(await this.settings.text('bot.openApp')) } : {});
    if (!res.ok && res.code === 403) await this.prisma.user.updateMany({ where: { OR: [{ chatId }, { telegramId: chatId }] }, data: { botBlocked: true } });
    return res;
  }

  private async onWithdrawal(id: string, status: string) {
    if (status !== 'SENT' && status !== 'FAILED' && status !== 'PENDING' && status !== 'REJECTED') return;
    const w = await this.prisma.withdrawalRequest.findUnique({ where: { id }, include: { user: true, prize: true } });
    if (!w) return;
    if (status === 'PENDING') {
      if (w.status !== 'PENDING' || !w.requiresManual) return;
      const who = w.user.username ? `@${w.user.username}` : w.user.firstName ?? w.user.telegramId;
      const text = `📦 Вывод на проверке
Подарок: ${w.prize.name}
Стоимость: ${w.prize.starCost} ⭐
Игрок: ${who} (ID ${w.user.telegramId})`;
      const reply_markup = { inline_keyboard: [[
        { text: '✅ Принять', callback_data: `ab:wa:${w.id}` },
        { text: '❌ Отклонить', callback_data: `ab:wr:${w.id}` },
      ]] };
      for (const id of await this.adminsWith('withdrawals.manage')) {
        const result = await this.telegram.send(id, text, { reply_markup });
        if (!result.ok) this.logger.warn({ msg: 'withdrawal review notify failed', withdrawalId: w.id, admin: id, error: result.description });
      }
      return;
    }
    const chat = w.user.chatId ?? w.user.telegramId;
    if (status === 'REJECTED') {
      await this.toUser(chat, `Заявка на вывод «${w.prize.name}» отклонена. Подарок возвращён в инвентарь.`, true);
      return;
    }
    if (status === 'SENT') {
      await this.toUser(chat, fill(await this.settings.text('bot.giftSent'), { prize: w.prize.name }), true);
      return;
    }
    if (w.errorCode === 'PEER_UNRESOLVED' || w.errorCode === 'PEER_ID_INVALID') {
      const acc = await this.prisma.giftAccountSession.findFirst({ where: { isActive: true } });
      const contact = (await this.settings.get('withdrawal')).contactUsername?.replace(/^@/, '') || acc?.username;
      if (contact) {
        await this.toUser(chat, fill(await this.settings.text('bot.writeGiftAccount'), { username: contact }));
        return;
      }
    }
    await this.toUser(chat, fill(await this.settings.text('bot.giftFailed'), { prize: w.prize.name, reason: w.userMessage ?? 'ошибка отправки' }), true);
  }

  /**
   * Новое обращение в поддержку → личное сообщение всем админам с правом support.manage
   * и кнопкой, которая открывает раздел «Поддержка» в админке (Mini App).
   */
  async onSupportTicket(ticketId: string) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, include: { user: true } });
    if (!t || !this.telegram.enabled) return;
    const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const who = t.user.username ? `@${t.user.username}` : t.user.firstName ?? t.user.telegramId;
    const text = `<b>Новое обращение в поддержку</b>\nОт: ${esc(who)} (ID ${t.user.telegramId})\nТема: ${esc(t.subject)}\n\n${esc(t.message.slice(0, 900))}`;
    const reply_markup = { inline_keyboard: [[{ text: '✍️ Ответить здесь', callback_data: `ab:sr:${t.id}` }], [{ text: 'Открыть в админке', web_app: { url: this.telegram.webAppUrl('/admin/#/support') } }]] };
    for (const id of await this.adminsWith('support.manage')) {
      const r = await this.telegram.send(id, text, { parse_mode: 'HTML', reply_markup });
      if (!r.ok) this.logger.warn({ msg: 'support notify failed', admin: id, error: r.description });
    }
  }

  /** Telegram ID админов из белого списка (env + включённые записи), у которых есть право perm. */
  async adminsWith(perm: Permission): Promise<string[]> {
    const out = new Set<string>();
    for (const id of loadEnv().ADMIN_IDS) {
      const a = await resolveAdmin(this.prisma, id);
      if (a && can(a.role, perm)) out.add(id);
    }
    for (const row of await this.prisma.adminUser.findMany({ where: { enabled: true } })) {
      const a = await resolveAdmin(this.prisma, row.telegramId);
      if (a && can(a.role, perm)) out.add(row.telegramId);
    }
    return [...out];
  }

  /** Алерты дедуплицируются по типу: не чаще раза в 10 минут. */
  async alertAdmins(kind: string, text: string) {
    if (!(await this.kv.setNx(`alert:dedupe:${kind}`, '1', 600))) return;
    this.logger.warn({ msg: 'admin alert', kind, text });
    const ids = new Set(loadEnv().ADMIN_IDS);
    const extra = await this.prisma.adminUser.findMany({ where: { enabled: true, role: { in: ['OWNER', 'ADMIN'] } } });
    for (const a of extra) ids.add(a.telegramId);
    for (const id of ids) await this.telegram.send(id, `Алерт: ${text}`);
  }
}
