/**
 * Мьютекс по ключу внутри процесса (приложение — один инстанс по требованию
 * юзербота, поэтому распределённая блокировка не нужна). Используется для
 * сериализации денежных операций одного пользователя: прокрут, обмен, вывод.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  /** Выполнить fn эксклюзивно по key. tryOnly=true — сразу отказ, если занято. */
  async run<T>(key: string, fn: () => Promise<T>, opts: { tryOnly?: boolean } = {}): Promise<T> {
    const prev = this.tails.get(key);
    if (prev && opts.tryOnly) throw new MutexBusyError();
    let release!: () => void;
    const current = new Promise<void>((r) => (release = r));
    const tail = (prev ?? Promise.resolve()).then(() => current);
    this.tails.set(key, tail);
    try {
      if (prev) await prev;
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  isLocked(key: string) {
    return this.tails.has(key);
  }
}

export class MutexBusyError extends Error {
  constructor() {
    super('busy');
  }
}
