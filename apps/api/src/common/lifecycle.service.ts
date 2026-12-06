import { Injectable, Logger } from '@nestjs/common';

/**
 * Состояние жизненного цикла процесса. При получении SIGTERM флаг
 * shuttingDown переводит /health в 503, а фоновые воркеры (очередь
 * подарков, рассылки) перестают брать новые задачи и регистрируют
 * «текущую работу», которую shutdown дожидается (см. main.ts).
 */
@Injectable()
export class LifecycleService {
  private readonly logger = new Logger(LifecycleService.name);
  private shuttingDown = false;
  private readonly inFlight = new Set<Promise<unknown>>();
  readonly startedAt = new Date();

  get isShuttingDown() {
    return this.shuttingDown;
  }

  markShuttingDown(signal: string) {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.logger.warn({ msg: 'shutdown requested', signal, inFlight: this.inFlight.size });
  }

  /** Обернуть критичную операцию (отправка подарка, платёж), чтобы shutdown её дождался. */
  track<T>(work: Promise<T>): Promise<T> {
    this.inFlight.add(work);
    work.finally(() => this.inFlight.delete(work)).catch(() => undefined);
    return work;
  }

  async drain(timeoutMs: number): Promise<boolean> {
    if (this.inFlight.size === 0) return true;
    this.logger.log({ msg: 'waiting for in-flight work', count: this.inFlight.size });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const done = Promise.allSettled([...this.inFlight]).then(() => true as const);
    const result = await Promise.race([done, timeout]);
    if (timer) clearTimeout(timer);
    return result;
  }
}
