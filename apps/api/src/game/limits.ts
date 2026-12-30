import type { User } from '@prisma/client';
import { Errors } from '../common/errors';
import { startOfUtcDay } from '../common/util';
import type { PrismaService } from '../prisma/prisma.service';
import type { SettingsService } from '../settings/settings.service';

/** События журнала, из которых складывается результат игрока против сервиса. Арена — игра между игроками. */
export const GAME_EVENTS = ['ROAD_BET', 'ROAD_WIN', 'UPGRADE_WIN', 'UPGRADE_LOSE', 'MINES_BET', 'MINES_WIN'];
type Event = { type: string; detailsJson: string | null };

/** Сколько звёзд игрок выиграл (плюс) или проиграл (минус) в этом событии. */
export function gameNet({ type, detailsJson }: Event): number {
  const d = JSON.parse(detailsJson ?? '{}') as Record<string, number | undefined>;
  if (type === 'UPGRADE_WIN') return (d.value ?? 0) - (d.stake ?? 0);
  if (type === 'UPGRADE_LOSE') return -(d.stake ?? 0);
  if (type.endsWith('_BET')) return -(d.amount ?? 0);
  return d.payout ?? 0;
}

/** Закрыты ли игроку игры: ставка у него тогда не принимается вовсе. */
export async function assertNotBlocked(settings: SettingsService, user: User) {
  const { blocked = [] } = await settings.get('games');
  if (blocked.includes(user.telegramId)) throw Errors.validation('Игры для вас закрыты');
}

/** Перед каждой новой ставкой: запрет на игры и дневной лимит чистого выигрыша. */
export async function assertCanPlay(db: PrismaService, settings: SettingsService, user: User) {
  await assertNotBlocked(settings, user);
  const { dayWin = 0 } = await settings.get('games');
  if (!dayWin) return;
  const events = await db.auditEvent.findMany({ where: { userId: user.id, createdAt: { gte: startOfUtcDay() }, type: { in: GAME_EVENTS } }, select: { type: true, detailsJson: true } });
  if (events.reduce((n, e) => n + gameNet(e), 0) >= dayWin) throw Errors.validation(`На сегодня хватит: дневной предел выигрыша ${dayWin.toLocaleString('ru-RU')} ★. Приходите завтра`);
}
