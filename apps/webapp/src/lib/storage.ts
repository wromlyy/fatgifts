/** sessionStorage с in-memory фолбэком (в песочницах и некоторых WebView хранилище бросает). */
const memory = new Map<string, string>();

export const safeStorage = {
  get(key: string): string | null {
    try {
      return window.sessionStorage.getItem(key) ?? memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  },
  set(key: string, value: string) {
    memory.set(key, value);
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      /* in-memory only */
    }
  },
  remove(key: string) {
    memory.delete(key);
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};
