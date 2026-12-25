import { Injectable } from '@nestjs/common';
import { DEFAULT_CONTENT, DEFAULT_SETTINGS, GameSettings, SettingsSection, SETTINGS_SECTIONS } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Настройки из таблицы Setting с коротким кешем в памяти (5 с), чтобы
 * изменения в админке применялись почти мгновенно без нагрузки на БД.
 */
@Injectable()
export class SettingsService {
  private cache: { at: number; value: Promise<GameSettings> } | null = null;
  private contentCache: { at: number; value: Promise<Record<string, string>> } | null = null;
  private static readonly TTL_MS = 5_000;

  constructor(private readonly prisma: PrismaService) {}

  async all(): Promise<GameSettings> {
    if (this.cache && Date.now() - this.cache.at < SettingsService.TTL_MS) return this.cache.value;
    const value = this.loadAll();
    this.cache = { at: Date.now(), value };
    try {
      return await value;
    } catch (err) {
      if (this.cache?.value === value) this.cache = null;
      throw err;
    }
  }

  private async loadAll(): Promise<GameSettings> {
    const rows = await this.prisma.setting.findMany({ where: { key: { startsWith: 'settings.' } } });
    const value = structuredClone(DEFAULT_SETTINGS) as GameSettings;
    for (const row of rows) {
      const section = row.key.slice('settings.'.length) as SettingsSection;
      if (!SETTINGS_SECTIONS.includes(section)) continue;
      try {
        Object.assign(value[section] as object, JSON.parse(row.value));
      } catch {
        /* битое значение — остаются значения по умолчанию */
      }
    }
    return value;
  }

  async get<K extends SettingsSection>(section: K): Promise<GameSettings[K]> {
    return (await this.all())[section];
  }

  async update<K extends SettingsSection>(section: K, patch: Partial<GameSettings[K]>, by: string) {
    const current = await this.get(section);
    const next = { ...current, ...patch };
    await this.prisma.setting.upsert({
      where: { key: `settings.${section}` },
      create: { key: `settings.${section}`, value: JSON.stringify(next), updatedBy: by },
      update: { value: JSON.stringify(next), updatedBy: by },
    });
    this.cache = null;
    return next;
  }

  async content(): Promise<Record<string, string>> {
    if (this.contentCache && Date.now() - this.contentCache.at < SettingsService.TTL_MS) return this.contentCache.value;
    const value = this.loadContent();
    this.contentCache = { at: Date.now(), value };
    try {
      return await value;
    } catch (err) {
      if (this.contentCache?.value === value) this.contentCache = null;
      throw err;
    }
  }

  private async loadContent(): Promise<Record<string, string>> {
    const rows = await this.prisma.setting.findMany({ where: { key: { startsWith: 'content.' } } });
    const value: Record<string, string> = { ...DEFAULT_CONTENT };
    for (const r of rows) {
      try {
        value[r.key.slice('content.'.length)] = JSON.parse(r.value);
      } catch {
        /* skip */
      }
    }
    return value;
  }

  async text(key: string): Promise<string> {
    return (await this.content())[key] ?? DEFAULT_CONTENT[key] ?? key;
  }

  async setContent(key: string, value: string, by: string) {
    await this.prisma.setting.upsert({
      where: { key: `content.${key}` },
      create: { key: `content.${key}`, value: JSON.stringify(value), updatedBy: by },
      update: { value: JSON.stringify(value), updatedBy: by },
    });
    this.contentCache = null;
  }

  invalidate() {
    this.cache = null;
    this.contentCache = null;
  }
}
