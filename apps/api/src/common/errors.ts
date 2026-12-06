import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@fw/shared';

/** Ошибка домена с машиночитаемым кодом (фронт показывает по коду нужный экран). */
export class AppError extends HttpException {
  constructor(
    readonly code: ErrorCode | string,
    message: string,
    status: number = HttpStatus.BAD_REQUEST,
    readonly details?: unknown,
  ) {
    super({ statusCode: status, code, message, details }, status);
  }
}

export const Errors = {
  captcha: (details?: unknown) => new AppError('CAPTCHA_REQUIRED', 'Нужна проверка', 403, details),
  channels: (details?: unknown) => new AppError('CHANNELS_REQUIRED', 'Подпишитесь на каналы', 403, details),
  banned: (reason?: string) => new AppError('BANNED', reason ?? 'Доступ ограничен', 403),
  maintenance: (message: string) => new AppError('MAINTENANCE', message, 503),
  rateLimited: () => new AppError('RATE_LIMITED', 'Слишком часто. Подождите немного', 429),
  busy: () => new AppError('BUSY', 'Предыдущий запрос ещё обрабатывается', 409),
  notFound: (what = 'Объект') => new AppError('NOT_FOUND', `${what} не найден`, 404),
  notAllowed: (message: string) => new AppError('NOT_ALLOWED', message, 403),
  validation: (message: string, details?: unknown) => new AppError('VALIDATION', message, 400, details),
  noSpins: () => new AppError('NO_SPINS', 'Нет доступных прокрутов', 400),
  cooldown: (until: Date) => new AppError('COOLDOWN', 'Попробуйте позже', 429, { until: until.toISOString() }),
  withdrawDenied: (message: string, details?: unknown) => new AppError('WITHDRAW_DENIED', message, 403, details),
};
