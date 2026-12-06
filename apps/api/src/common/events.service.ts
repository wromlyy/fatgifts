import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';

/**
 * Доменные события внутри процесса: развязывают модули без циклических
 * зависимостей (капча → рефералы, прокрут → лента/задания, вывод → уведомления).
 */
export interface DomainEvents {
  'captcha.passed': { userId: string; trigger: string };
  'captcha.failed': { userId: string; failStreak: number };
  'spin.created': { userId: string; spinId: string; prizeType: string; prizeId: string; shadow: boolean; first: boolean };
  'payment.paid': { userId: string; paymentId: string; amountStars: number };
  'withdrawal.updated': { withdrawalId: string; userId: string; status: string };
  'risk.flagged': { userId: string; score: number; decision: string; action: string };
  'alert': { kind: string; text: string };
  'giveaway.joined': { giveawayId: string; userId: string };
  'support.created': { ticketId: string };
}

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  emit<K extends keyof DomainEvents>(event: K, payload: DomainEvents[K]) {
    // Асинхронно: подписчики не блокируют и не ломают исходную операцию.
    setImmediate(() => {
      for (const listener of this.emitter.listeners(event)) {
        Promise.resolve()
          .then(() => (listener as (p: DomainEvents[K]) => unknown)(payload))
          .catch((err) => this.logger.error({ msg: 'event handler failed', event, error: String(err?.message ?? err) }));
      }
    });
  }

  on<K extends keyof DomainEvents>(event: K, handler: (payload: DomainEvents[K]) => unknown | Promise<unknown>) {
    this.emitter.on(event, handler);
  }
}
