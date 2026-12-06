import { Injectable, Logger } from '@nestjs/common';
import type { BotChat } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from '../telegram/telegram.service';
import { Errors } from '../common/errors';

interface TgChatMember {
  status: string;
  can_post_messages?: boolean;
  can_invite_users?: boolean;
}

/**
 * Каналы и группы бота. Бот сам узнаёт о них из апдейта my_chat_member, когда его
 * добавляют админом, — в админке канал выбирается из списка (для публикаций и условий
 * подписки), а проверка подписки гарантированно работает: бот там администратор.
 */
@Injectable()
export class ChatsService {
  private readonly logger = new Logger(ChatsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  async upsert(chat: { id: number | string; title?: string; username?: string; type: string }, member: TgChatMember): Promise<BotChat> {
    const admin = member.status === 'administrator' || member.status === 'creator';
    const data = {
      title: chat.title ?? (chat.username ? `@${chat.username}` : String(chat.id)),
      username: chat.username ?? null,
      type: chat.type,
      botStatus: member.status === 'creator' ? 'administrator' : member.status,
      // В группах право «публиковать» не выдаётся отдельно — писать может любой участник.
      canPost: admin && (chat.type !== 'channel' || member.can_post_messages !== false),
      canInvite: admin && member.can_invite_users !== false,
    };
    return this.prisma.botChat.upsert({ where: { chatId: String(chat.id) }, create: { chatId: String(chat.id), ...data }, update: data });
  }

  list() {
    return this.prisma.botChat.findMany({ where: { type: { in: ['channel', 'supergroup', 'group'] } }, orderBy: [{ botStatus: 'asc' }, { title: 'asc' }] });
  }

  /** Добавить/обновить по @username или -100… id: бот должен уже быть в канале. */
  async refresh(ref: string): Promise<BotChat> {
    if (!this.telegram.enabled) throw Errors.notAllowed('Бот не настроен');
    const id = ref.trim();
    if (!/^(@[A-Za-z0-9_]{4,64}|-100\d{5,20}|-\d{5,20})$/.test(id)) throw Errors.validation('Канал: @username или -100… id');
    try {
      const chat = (await this.telegram.raw.getChat({ chat_id: id })) as { id: number; title?: string; username?: string; type: string };
      const me = (await this.telegram.raw.getChatMember({ chat_id: id, user_id: this.telegram.bot!.botInfo.id })) as TgChatMember;
      return this.upsert(chat, me);
    } catch (err) {
      throw Errors.validation(`Бот не видит канал ${id}: ${TelegramService.describe(err).description}. Добавьте бота в администраторы канала.`);
    }
  }

  async get(chatId: string) {
    return this.prisma.botChat.findFirst({ where: { OR: [{ chatId }, ...(chatId.startsWith('@') ? [{ username: chatId.slice(1) }] : [])] } });
  }

  /** Ссылка для подписки: публичный канал — t.me/<username>, закрытый — пригласительная ссылка бота. */
  async joinLink(chatId: string): Promise<string | null> {
    const chat = await this.get(chatId);
    if (chat?.username) return `https://t.me/${chat.username}`;
    if (chatId.startsWith('@')) return `https://t.me/${chatId.slice(1)}`;
    if (chat?.inviteLink) return chat.inviteLink;
    if (!chat?.canInvite || !this.telegram.enabled) return null;
    try {
      const link = (await this.telegram.raw.createChatInviteLink({ chat_id: chat.chatId, name: 'Колесо подарков' })) as { invite_link: string };
      await this.prisma.botChat.update({ where: { id: chat.id }, data: { inviteLink: link.invite_link } });
      return link.invite_link;
    } catch (err) {
      this.logger.warn({ msg: 'createChatInviteLink failed', chatId, error: TelegramService.describe(err).description });
      return null;
    }
  }
}
