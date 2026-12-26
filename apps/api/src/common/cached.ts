/**
 * Общее для всех игроков значение (колесо, каналы, лента): одно чтение из базы на ttlMs,
 * сколько бы игроков ни пришло. Параллельные запросы ждут одно и то же чтение; ошибка не кешируется.
 */
export class Cached<T> {
  private entry: { at: number; value: Promise<T> } | null = null;

  constructor(
    private readonly ttlMs: number,
    private readonly load: () => Promise<T>,
  ) {}

  get(): Promise<T> {
    if (this.entry && Date.now() - this.entry.at < this.ttlMs) return this.entry.value;
    const entry = { at: Date.now(), value: this.load() };
    this.entry = entry;
    entry.value.catch(() => {
      if (this.entry === entry) this.entry = null;
    });
    return entry.value;
  }

  invalidate() {
    this.entry = null;
  }
}
