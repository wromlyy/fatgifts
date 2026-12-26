import { Injectable, Logger } from '@nestjs/common';
import type { RequiredChannel, User } from '@prisma/client';
import type { ChannelGateDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { KvService } from '../common/kv.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { Cached } from '../common/cached';

export type GateMode = 'ENTRY' | 'SPIN' | 'WITHDRAWAL';

const MEMBER_STATUSES = new Set(['creator', 'administrator', 'member']);

/**
 * Обязательные подписки. Проверка через getChatMember (бот должен быть
 * админом канала), кеш результата с коротким TTL, учёт подписок/отписок,
 * разовая награда за подписку, обработка потери прав бота.
 */
@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly kv: KvService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  /** Каналы, применимые к режиму: ENTRY нужен всегда; SPIN — также ENTRY; WITHDRAWAL — все. */
  async channelsFor(mode: GateMode): Promise<RequiredChannel[]> {
    const modes = mode === 'ENTRY' ? ['ENTRY'] : mode === 'SPIN' ? ['ENTRY', 'SPIN'] : ['ENTRY', 'SPIN', 'WITHDRAWAL'];
    return (await this.enabled.get()).filter((c) => modes.includes(c.mode));
  }

  private readonly enabled = new Cached<RequiredChannel[]>(5_000, () => this.prisma.requiredChannel.findMany({ where: { enabled: true }, orderBy: { sortOrder: 'asc' } }));

  /** Список каналов изменён в админке. */
  invalidate() {
    this.enabled.invalidate();
  }

  /** Проверка членства (null — проверить невозможно, у бота нет доступа). */
  async isMember(channel: RequiredChannel, user: User, force = false): Promise<boolean | null> {
    if (!this.telegram.enabled) return null;
    const cacheKey = `chm:${channel.id}:${user.telegramId}`;
    const { cacheTtlSec } = await this.settings.get('channels');
    if (!force) {
      const cached = await this.kv.get(cacheKey);
      if (cached !== null) return cached === '1';
    }
    try {
      const m = await this.telegram.raw.getChatMember({ chat_id: channel.chatId, user_id: Number(user.telegramId) });
      const member = MEMBER_STATUSES.has(m.status) || (m.status === 'restricted' && Boolean((m as { is_member?: boolean }).is_member));
      await this.kv.set(cacheKey, member ? '1' : '0', member ? cacheTtlSec : Math.min(15, cacheTtlSec));
      await this.recordState(channel, user, member);
      if (!channel.botHasAccess) {
        await this.prisma.requiredChannel.update({ where: { id: channel.id }, data: { botHasAccess: true, accessCheckedAt: new Date() } });
      this.invalidate();
      }
      return member;
    } catch (err) {
      const d = TelegramService.describe(err);
      // 400 "member list is inaccessible" / "chat not found", 403 — бот потерял права
      if (d.code === 400 || d.code === 403) {
        if (/user not found|participant_id_invalid/i.test(d.description)) return false;
        await this.markNoAccess(channel, d.description);
        return null;
      }
      this.logger.warn({ msg: 'getChatMember failed', channel: channel.chatId, error: d.description });
      return null;
    }
  }

  /**
   * Подписка на произвольный канал (условие розыгрыша). null — бот не может проверить
   * (не админ канала / канал не найден). Короткий кеш, как у ОП.
   */
  async isMemberOfChat(chatId: string, telegramId: string, force = false): Promise<boolean | null> {
    if (!this.telegram.enabled) return null;
    const cacheKey = `chm:chat:${chatId}:${telegramId}`;
    const { cacheTtlSec } = await this.settings.get('channels');
    if (!force) {
      const cached = await this.kv.get(cacheKey);
      if (cached !== null) return cached === '1' ? true : cached === '0' ? false : null;
    }
    try {
      const m = await this.telegram.raw.getChatMember({ chat_id: chatId, user_id: Number(telegramId) });
      const member = MEMBER_STATUSES.has(m.status) || (m.status === 'restricted' && Boolean((m as { is_member?: boolean }).is_member));
      await this.kv.set(cacheKey, member ? '1' : '0', member ? cacheTtlSec : Math.min(15, cacheTtlSec));
      return member;
    } catch (err) {
      const d = TelegramService.describe(err);
      if (/user not found|participant_id_invalid/i.test(d.description)) return false;
      await this.kv.set(cacheKey, 'x', 30);
      this.logger.warn({ msg: 'getChatMember (giveaway) failed', chat: chatId, error: d.description });
      return null;
    }
  }

  /** Может ли бот проверять подписку на канал (нужны права администратора). */
  async botCanCheck(chatId: string): Promise<{ ok: boolean; title?: string; error?: string }> {
    if (!this.telegram.enabled) return { ok: false, error: 'BOT_TOKEN не задан' };
    try {
      const me = this.telegram.bot!.botInfo.id;
      const m = await this.telegram.raw.getChatMember({ chat_id: chatId, user_id: me });
      const chat = await this.telegram.raw.getChat({ chat_id: chatId }).catch(() => null);
      return { ok: m.status === 'administrator' || m.status === 'creator', title: (chat as { title?: string } | null)?.title, error: m.status === 'administrator' || m.status === 'creator' ? undefined : `статус бота: ${m.status}` };
    } catch (err) {
      return { ok: false, error: TelegramService.describe(err).description };
    }
  }

  async markNoAccess(channel: RequiredChannel, reason: string) {
    if (channel.botHasAccess) {
      await this.prisma.requiredChannel.update({ where: { id: channel.id }, data: { botHasAccess: false, accessCheckedAt: new Date() } });
      this.invalidate();
      this.events.emit('alert', { kind: 'channel_access', text: `Бот потерял доступ к каналу ${channel.title} (${channel.chatId}): ${reason}. Проверка ОП по нему пропускается.` });
      await this.audit.event('CHANNEL_NO_ACCESS', { channel: channel.chatId, reason }, { severity: 'WARN' });
    }
  }

  private async recordState(channel: RequiredChannel, user: User, isMember: boolean) {
    const prev = await this.prisma.channelCheck.findUnique({ where: { channelId_userId: { channelId: channel.id, userId: user.id } } });
    if (!prev) {
      await this.prisma.channelCheck.create({ data: { channelId: channel.id, userId: user.id, isMember, everMember: isMember } });
      if (isMember) await this.prisma.requiredChannel.update({ where: { id: channel.id }, data: { joinedCount: { increment: 1 } } });
    } else if (prev.isMember !== isMember) {
      await this.prisma.channelCheck.update({
        where: { id: prev.id },
        data: { isMember, everMember: prev.everMember || isMember, checkedAt: new Date() },
      });
      await this.prisma.requiredChannel.update({
        where: { id: channel.id },
        data: isMember ? { joinedCount: { increment: 1 } } : { leftCount: { increment: 1 } },
      });
    }
    if (isMember && (channel.rewardCoins > 0 || channel.rewardSpins > 0)) await this.grantReward(channel, user);
  }

  /** Разовая награда за подписку. Атомарно через updateMany(rewarded=false). */
  private async grantReward(channel: RequiredChannel, user: User) {
    const res = await this.prisma.channelCheck.updateMany({
      where: { channelId: channel.id, userId: user.id, rewarded: false },
      data: { rewarded: true },
    });
    if (res.count === 0) return;
    await this.prisma.user.update({
      where: { id: user.id },
      data: { coins: { increment: channel.rewardCoins }, spinsBalance: { increment: channel.rewardSpins } },
    });
  }

  async gate(user: User, mode: GateMode, force = false): Promise<ChannelGateDto> {
    const cfg = await this.settings.get('channels');
    const channels = await this.channelsFor(mode);
    const result = [];
    let ok = 0;
    let checkable = 0;
    for (const ch of channels) {
      const member = ch.botHasAccess || force ? await this.isMember(ch, user, force) : null;
      if (member !== null) checkable++;
      if (member === true) ok++;
      result.push({
        id: ch.id,
        title: ch.title,
        link: ch.inviteLink ?? (ch.chatId.startsWith('@') ? `https://t.me/${ch.chatId.slice(1)}` : null),
        isMember: member !== false,
        rewardCoins: ch.rewardCoins,
        rewardSpins: ch.rewardSpins,
      });
    }
    const need = cfg.matchMode === 'ALL' ? checkable : Math.min(cfg.anyCount, checkable);
    const passed = checkable === 0 || ok >= need;
    // Важен сам факт проверки, поэтому отметку обновляем не чаще раза в час, а не на каждую крутку.
    if (passed && channels.length && !(user.channelsOkAt && Date.now() - user.channelsOkAt.getTime() < 3_600_000)) {
      await this.prisma.user.updateMany({ where: { id: user.id }, data: { channelsOkAt: new Date() } });
    }
    return { ok: passed, mode, matchMode: cfg.matchMode, need, channels: result };
  }

  /** Проверка прав бота в канале (кнопка в админке). */
  async checkBotAccess(channelId: string): Promise<{ ok: boolean; status?: string; error?: string; title?: string }> {
    const ch = await this.prisma.requiredChannel.findUniqueOrThrow({ where: { id: channelId } });
    if (!this.telegram.enabled) return { ok: false, error: 'BOT_TOKEN не задан' };
    try {
      const me = this.telegram.bot!.botInfo.id;
      const m = await this.telegram.raw.getChatMember({ chat_id: ch.chatId, user_id: me });
      const ok = m.status === 'administrator' || m.status === 'creator';
      const chat = await this.telegram.raw.getChat({ chat_id: ch.chatId }).catch(() => null);
      await this.prisma.requiredChannel.update({ where: { id: ch.id }, data: { botHasAccess: ok, accessCheckedAt: new Date() } });
      this.invalidate();
      return { ok, status: m.status, title: (chat as { title?: string } | null)?.title };
    } catch (err) {
      const d = TelegramService.describe(err);
      await this.markNoAccess(ch, d.description);
      return { ok: false, error: d.description };
    }
  }

  /** Апдейт chat_member от Telegram: точный учёт отписок без опроса. */
  async onChatMemberUpdate(chatId: string, chatUsername: string | undefined, telegramUserId: string, status: string) {
    const ch = await this.prisma.requiredChannel.findFirst({
      where: { OR: [{ chatId }, ...(chatUsername ? [{ chatId: `@${chatUsername}` }] : [])] },
    });
    if (!ch) return;
    const user = await this.prisma.user.findUnique({ where: { telegramId: telegramUserId } });
    if (!user) return;
    const member = MEMBER_STATUSES.has(status);
    await this.kv.del(`chm:${ch.id}:${user.telegramId}`);
    await this.recordState(ch, user, member);
  }
}
