import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { NewMessage, NewMessageEvent } from 'telegram/events';
import { computeCheck } from 'telegram/Password';
import bigInt from 'big-integer';
import type { GiftAccountSession, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { decryptAesGcm, encryptAesGcm } from '../common/crypto';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadEnv } from '../config/env';
import { sleep } from '../common/util';
import { parseSessionFile, SessionFileError, toStringSession } from './session-file';
import { cooldownSeconds, pickOwnedNft, type OwnedNft, type SavedNft } from './nft-transfer.core';

export interface CatalogGift {
  id: string;
  stars: number;
  limited: boolean;
  soldOut: boolean;
  remains: number | null;
  total: number | null;
  emoji: string | null;
}

/** Ошибка MTProto в нормализованном виде. */
export interface MtError {
  code: string;
  seconds?: number;
  message: string;
}

export function normalizeMtError(err: unknown): MtError {
  const e = err as { errorMessage?: string; seconds?: number; message?: string; code?: number };
  const raw = e?.errorMessage ?? e?.message ?? String(err);
  const flood = /FLOOD_WAIT_(\d+)/.exec(raw) ?? /A wait of (\d+) seconds/.exec(raw);
  if (flood || typeof e?.seconds === 'number') return { code: 'FLOOD_WAIT', seconds: e?.seconds ?? Number(flood?.[1] ?? 30), message: raw };
  const m = /^([A-Z_0-9]{3,})/.exec(raw);
  return { code: m ? m[1] : 'UNKNOWN', message: raw };
}

/** GramJS не ограничивает ожидание ответа: без предела зависший запрос навсегда блокирует подключение. Отправку подарков так не прерывать. */
export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('TIMEOUT: Telegram не ответил')), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Закрыть клиент насовсем. Одного disconnect() мало: фоновый цикл GramJS продолжает пинговать закрытое
 * соединение и до перезапуска пишет в лог TIMEOUT. Его останавливает только destroy().
 */
export async function closeClient(client: TelegramClient) {
  await withTimeout(client.destroy(), 10_000).catch(() => undefined);
}

const DEAD_SESSION = new Set(['AUTH_KEY_UNREGISTERED', 'SESSION_REVOKED', 'AUTH_KEY_DUPLICATED', 'USER_DEACTIVATED', 'USER_DEACTIVATED_BAN', 'SESSION_EXPIRED']);

/**
 * Подарочный аккаунт (юзербот, gramJS). ТОЛЬКО отправка подарков.
 * Сессия StringSession хранится в БД зашифрованной AES-256-GCM и не логируется.
 * Один процесс — одно подключение (иначе AUTH_KEY_DUPLICATED).
 */
@Injectable()
export class GiftAccountService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(GiftAccountService.name);
  private readonly env = loadEnv();
  private client: TelegramClient | null = null;
  private connecting: Promise<void> | null = null;
  private pendingAuth: { client: TelegramClient; phone: string; phoneCodeHash: string; creds: { apiId: number; apiHash: string; source: 'env' | 'admin' } } | null = null;
  private catalogCache: { at: number; gifts: CatalogGift[] } | null = null;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  /** API ID / hash: из переменных окружения или введённые в админке (хранятся в БД, hash зашифрован). */
  private creds: { apiId: number; apiHash: string; source: 'env' | 'admin' } | null = null;
  private keyCache: string | null = null;

  /**
   * Ключ шифрования сессии: SESSION_ENCRYPTION_KEY, а если не задан — сгенерированный один раз
   * и сохранённый рядом с базой (на постоянном томе /data). Так подарочный аккаунт можно подключить
   * из админки без правки окружения.
   */
  get key(): string {
    if (this.env.SESSION_ENCRYPTION_KEY) return this.env.SESSION_ENCRYPTION_KEY;
    if (this.keyCache) return this.keyCache;
    // Ключ хранится в постоянной папке данных (Bothost: /app/data) — рядом с базой и загрузками.
    const dbFile = /^file:(.+)$/.exec(this.env.DATABASE_URL)?.[1];
    const file = join(this.env.DATA_DIR || (dbFile ? dirname(dbFile) : process.cwd()), '.session-key');
    try {
      const k = readFileSync(file, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(k)) return (this.keyCache = k);
    } catch {
      /* ключа ещё нет */
    }
    const k = randomBytes(32).toString('hex');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, k, { mode: 0o600 });
    this.logger.warn({ msg: 'SESSION_ENCRYPTION_KEY not set: generated key file', file });
    return (this.keyCache = k);
  }

  /** Есть API ID / hash — можно входить и подключаться. */
  get configured() {
    return Boolean(this.creds ?? (this.env.TG_API_ID && this.env.TG_API_HASH));
  }

  get credsSource(): 'env' | 'admin' | null {
    return this.creds?.source ?? (this.env.TG_API_ID && this.env.TG_API_HASH ? 'env' : null);
  }

  get apiId(): number | null {
    return this.creds?.apiId ?? this.env.TG_API_ID ?? null;
  }

  private async loadCreds() {
    const rec = await this.record();
    if (rec.apiId && rec.apiHashEnc) {
      try {
        this.creds = { apiId: rec.apiId, apiHash: decryptAesGcm(rec.apiHashEnc, this.key), source: 'admin' };
        return;
      } catch {
        this.logger.warn({ msg: 'cannot decrypt stored API hash — key changed?' });
      }
    }
    this.creds = this.env.TG_API_ID && this.env.TG_API_HASH ? { apiId: this.env.TG_API_ID, apiHash: this.env.TG_API_HASH, source: 'env' } : null;
  }

  private requireCreds() {
    if (!this.creds) throw new Error('Укажите API ID и API hash (my.telegram.org → API development tools)');
    return this.creds;
  }

  get connected() {
    return Boolean(this.client?.connected);
  }

  async onModuleInit() {
    await this.loadCreds().catch(() => undefined);
    if (!this.configured) {
      this.logger.warn({ msg: 'gift account disabled: no API ID / hash (env or admin)' });
      return;
    }
    // Подключение в фоне — не задерживаем старт HTTP-сервера.
    void this.connect().catch(() => undefined);
  }

  async onApplicationShutdown() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.disconnectClient();
    if (this.pendingAuth) await closeClient(this.pendingAuth.client);
  }

  private async disconnectClient() {
    if (!this.client) return;
    const c = this.client;
    this.client = null;
    await closeClient(c);
  }

  async record(): Promise<GiftAccountSession> {
    const existing = await this.prisma.giftAccountSession.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'desc' } });
    return existing ?? this.prisma.giftAccountSession.create({ data: { status: 'DISCONNECTED' } });
  }

  private newClient(session = '', creds = this.requireCreds()) {
    const client = new TelegramClient(new StringSession(session), creds.apiId, creds.apiHash, {
      connectionRetries: 5,
      retryDelay: 2000,
      autoReconnect: true,
      floodSleepThreshold: 0, // FloodWait обрабатывает очередь, а не клиент молча
      deviceModel: 'FortuneWheel Gifts',
      appVersion: '1.0',
    });
    // Свои логи gramJS пишет в консоль — выключаем, чтобы не утекали детали сессии. Обрывы связи он чинит сам.
    client.setLogLevel('none' as never);
    client.onError = async (err) => this.logger.warn({ msg: 'gift account connection issue, reconnecting', error: normalizeMtError(err).message });
    return client;
  }

  private async openClient(client: TelegramClient): Promise<Api.User> {
    // connect() при неудаче не бросает ошибку, а возвращает false.
    if (!(await withTimeout(client.connect(), 90_000))) throw new Error('CONNECT_FAILED: нет связи с серверами Telegram');
    return (await withTimeout(client.getMe(), 30_000)) as Api.User;
  }

  async connect(): Promise<void> {
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const rec = await this.record();
      if (!rec.sessionEnc) {
        await this.prisma.giftAccountSession.update({ where: { id: rec.id }, data: { status: 'DISCONNECTED' } });
        return;
      }
      let session: string;
      try {
        session = decryptAesGcm(rec.sessionEnc, this.key);
      } catch {
        await this.fail(rec.id, 'Не удалось расшифровать сессию: изменён SESSION_ENCRYPTION_KEY? Нужна переавторизация.');
        return;
      }
      await this.disconnectClient();
      const client = this.newClient(session);
      try {
        const me = await this.openClient(client);
        this.client = client;
        client.addEventHandler((e: NewMessageEvent) => this.onIncoming(e), new NewMessage({ incoming: true }));
        await this.prisma.giftAccountSession.update({
          where: { id: rec.id },
          data: { status: 'CONNECTED', telegramUserId: me.id.toString(), username: me.username ?? null, connectedAt: new Date(), lastError: null },
        });
        this.logger.log({ msg: 'gift account connected', username: me.username });
        await this.refreshBalance().catch((err) => this.logger.warn({ msg: 'stars balance refresh failed', error: normalizeMtError(err).message }));
      } catch (err) {
        const e = normalizeMtError(err);
        await closeClient(client);
        await this.fail(rec.id, `${e.code}: ${e.message}`, DEAD_SESSION.has(e.code));
        if (!DEAD_SESSION.has(e.code)) this.scheduleReconnect();
      }
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private scheduleReconnect(delayMs = 60_000) {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => undefined);
    }, delayMs);
    this.reconnectTimer.unref();
  }

  private async fail(id: string, error: string, dead = false) {
    await this.prisma.giftAccountSession.update({ where: { id }, data: { status: 'ERROR', lastError: error.slice(0, 500), ...(dead ? { sessionEnc: null } : {}) } });
    this.logger.error({ msg: 'gift account error', error: error.slice(0, 200), sessionDropped: dead });
    this.events.emit('alert', { kind: 'gift_session', text: `Подарочный аккаунт: ${dead ? 'сессия недействительна, нужна переавторизация' : 'ошибка подключения'} — ${error.slice(0, 200)}` });
  }

  /** Обработка ошибки, пришедшей при отправке: мёртвая сессия → статус ERROR. */
  async handleSendError(e: MtError) {
    if (DEAD_SESSION.has(e.code)) {
      const rec = await this.record();
      await this.disconnectClient();
      await this.fail(rec.id, `${e.code}: ${e.message}`, true);
    } else if (!this.connected) {
      this.scheduleReconnect(10_000);
    }
  }

  /** Входящие сообщения: запоминаем access_hash для резолва получателей без username. */
  private async onIncoming(e: NewMessageEvent) {
    try {
      if (!e.isPrivate) return;
      const sender = (await e.message.getSender()) as Api.User | undefined;
      if (!sender || !(sender instanceof Api.User) || !sender.accessHash) return;
      await this.prisma.user.updateMany({ where: { telegramId: sender.id.toString() }, data: { giftAccessHash: sender.accessHash.toString() } });
    } catch {
      /* ignore */
    }
  }

  private requireClient(): TelegramClient {
    if (!this.client || !this.client.connected) throw Object.assign(new Error('GIFT_ACCOUNT_DISCONNECTED'), { errorMessage: 'GIFT_ACCOUNT_DISCONNECTED' });
    return this.client;
  }

  // ------------------------------------------------------------ Авторизация (админка / CLI)

  /**
   * Шаг 1: API ID / hash (если введены в админке) + номер → Telegram присылает код.
   * Новые API ID / hash сохраняются только после успешного входа.
   */
  async startLogin(phone: string, api?: { apiId: number; apiHash: string }) {
    if (!api && !this.configured) throw new Error('Укажите API ID и API hash (my.telegram.org → API development tools)');
    if (this.pendingAuth) await closeClient(this.pendingAuth.client);
    const creds = api ? { ...api, source: 'admin' as const } : this.requireCreds();
    const client = this.newClient('', creds);
    let res: { phoneCodeHash: string; isCodeViaApp: boolean };
    try {
      if (!(await withTimeout(client.connect(), 90_000))) throw new Error('CONNECT_FAILED: нет связи с Telegram');
      res = await client.sendCode({ apiId: creds.apiId, apiHash: creds.apiHash }, phone);
    } catch (err) {
      await closeClient(client);
      const e = normalizeMtError(err);
      const msg: Record<string, string> = {
        API_ID_INVALID: 'Неверный API ID или API hash — проверьте на my.telegram.org',
        API_ID_PUBLISHED_FLOOD: 'Этот API ID заблокирован Telegram — создайте своё приложение на my.telegram.org',
        PHONE_NUMBER_INVALID: 'Неверный номер телефона',
        PHONE_NUMBER_BANNED: 'Номер заблокирован в Telegram',
        PHONE_NUMBER_FLOOD: 'Слишком много попыток для этого номера — попробуйте позже',
        FLOOD_WAIT: `Слишком часто — подождите ${e.seconds ?? 60} с`,
      };
      throw new Error(msg[e.code] ?? e.code);
    }
    this.pendingAuth = { client, phone, phoneCodeHash: res.phoneCodeHash, creds };
    const rec = await this.record();
    await this.prisma.giftAccountSession.update({ where: { id: rec.id }, data: { status: 'AUTH_CODE', phoneMasked: phone.replace(/^(\+?\d{2})\d+(\d{2})$/, '$1•••••$2') } });
    return { viaApp: res.isCodeViaApp };
  }

  async submitCode(code: string, password?: string): Promise<{ needPassword: boolean }> {
    if (!this.pendingAuth) throw new Error('Сначала запросите код');
    const { client, phone, phoneCodeHash } = this.pendingAuth;
    try {
      await client.invoke(new Api.auth.SignIn({ phoneNumber: phone, phoneCodeHash, phoneCode: code.trim() }));
    } catch (err) {
      const e = normalizeMtError(err);
      if (e.code === 'SESSION_PASSWORD_NEEDED') {
        const rec = await this.record();
        await this.prisma.giftAccountSession.update({ where: { id: rec.id }, data: { status: 'AUTH_PASSWORD' } });
        // Пароль 2FA уже введён в форме — сразу проверяем его.
        if (password) {
          await this.submitPassword(password);
          return { needPassword: false };
        }
        return { needPassword: true };
      }
      const msg: Record<string, string> = { PHONE_CODE_INVALID: 'Неверный код', PHONE_CODE_EXPIRED: 'Код устарел — запросите новый', FLOOD_WAIT: `Слишком часто — подождите ${e.seconds ?? 60} с` };
      throw new Error(msg[e.code] ?? e.code);
    }
    await this.finishLogin(client);
    return { needPassword: false };
  }

  async submitPassword(password: string) {
    if (!this.pendingAuth) throw new Error('Сначала запросите код');
    const { client } = this.pendingAuth;
    const pwd = await client.invoke(new Api.account.GetPassword());
    const check = await computeCheck(pwd, password);
    try {
      await client.invoke(new Api.auth.CheckPassword({ password: check }));
    } catch (err) {
      const e = normalizeMtError(err);
      throw new Error(e.code === 'PASSWORD_HASH_INVALID' ? 'Неверный пароль двухэтапной аутентификации' : e.code);
    }
    await this.finishLogin(client);
  }

  private async finishLogin(client: TelegramClient) {
    const session = (client.session as StringSession).save();
    const creds = this.pendingAuth?.creds ?? this.requireCreds();
    await closeClient(client);
    this.pendingAuth = null;
    const rec = await this.record();
    // Сессия привязана к API ID, с которым вошли: сохраняем их вместе.
    await this.prisma.giftAccountSession.update({
      where: { id: rec.id },
      data: {
        sessionEnc: encryptAesGcm(session, this.key),
        status: 'DISCONNECTED',
        lastError: null,
        ...(creds.source === 'admin' ? { apiId: creds.apiId, apiHashEnc: encryptAesGcm(creds.apiHash, this.key) } : { apiId: null, apiHashEnc: null }),
      },
    });
    this.creds = creds;
    await this.audit.event('GIFT_ACCOUNT_LOGIN', { at: new Date().toISOString() }, { severity: 'WARN' });
    await this.connect();
  }

  /**
   * Импорт бинарного .session (Telethon / Pyrogram). Сессия сначала проверяется
   * отдельным подключением (getMe), и только после успеха заменяет текущую.
   * Старое подключение закрывается до проверки, чтобы не держать два ключа одновременно.
   */
  async importSessionFile(file: Buffer): Promise<{ format: string; userId: string; username: string | null; name: string; apiIdMismatch: boolean }> {
    if (!this.configured) throw new SessionFileError('Сначала укажите API ID и API hash (вход по коду) или задайте TG_API_ID / TG_API_HASH');
    const parsed = await parseSessionFile(file);
    const session = await toStringSession(parsed);

    if (this.pendingAuth) {
      await closeClient(this.pendingAuth.client);
      this.pendingAuth = null;
    }
    await this.disconnectClient();

    const probe = this.newClient(session);
    let me: Api.User;
    try {
      me = await this.openClient(probe);
    } catch (err) {
      const e = normalizeMtError(err);
      // Текущую рабочую сессию (если была) поднимаем обратно.
      void this.connect().catch(() => undefined);
      if (e.code === 'AUTH_KEY_UNREGISTERED' || e.code === 'SESSION_REVOKED' || e.code === 'USER_DEACTIVATED') {
        throw new SessionFileError('Сессия из файла недействительна: аккаунт вышел или сессия завершена в настройках Telegram');
      }
      if (e.code === 'AUTH_KEY_DUPLICATED') {
        throw new SessionFileError('Этот файл сейчас используется другой программой. Остановите её и загрузите файл снова');
      }
      throw new SessionFileError(`Не удалось войти по сессии из файла: ${e.code}`);
    } finally {
      await closeClient(probe);
    }

    if (me.bot) {
      void this.connect().catch(() => undefined);
      throw new SessionFileError('Это сессия бота — подарки может отправлять только пользовательский аккаунт');
    }
    if (parsed.userId && parsed.userId !== me.id.toString()) {
      void this.connect().catch(() => undefined);
      throw new SessionFileError('Аккаунт в файле не совпадает с данными сессии');
    }

    const rec = await this.record();
    await this.prisma.giftAccountSession.update({
      where: { id: rec.id },
      data: {
        sessionEnc: encryptAesGcm(session, this.key),
        status: 'DISCONNECTED',
        phoneMasked: me.phone ? `+${me.phone.slice(0, 2)}•••••${me.phone.slice(-2)}` : rec.phoneMasked,
        lastError: null,
      },
    });
    await this.audit.event('GIFT_ACCOUNT_SESSION_IMPORT', { format: parsed.format, userId: me.id.toString(), username: me.username ?? null }, { severity: 'WARN' });
    await this.connect();
    return {
      format: parsed.format,
      userId: me.id.toString(),
      username: me.username ?? null,
      name: [me.firstName, me.lastName].filter(Boolean).join(' '),
      apiIdMismatch: parsed.apiId !== null && parsed.apiId !== this.env.TG_API_ID,
    };
  }

  /**
   * Реальная картинка подарка из каталога Telegram.
   * Стикеры подарков анимированные (.tgs), поэтому берём статическую превью
   * (thumb документа: webp/jpeg) — именно то изображение, которое Telegram
   * показывает в списке подарков. Для .webp-стикеров отдаём сам документ.
   */
  async giftImage(giftId: string): Promise<{ buffer: Buffer; contentType: string } | null> {
    const client = this.requireClient();
    const res = await client.invoke(new Api.payments.GetStarGifts({ hash: 0 }));
    if (!(res instanceof Api.payments.StarGifts)) return null;
    const gift = res.gifts.find((g): g is Api.StarGift => g instanceof Api.StarGift && g.id.toString() === giftId);
    const doc = gift && gift.sticker instanceof Api.Document ? gift.sticker : null;
    if (!doc) return null;

    const isWebp = doc.mimeType === 'image/webp';
    if (isWebp) {
      const data = await client.downloadMedia(new Api.MessageMediaDocument({ document: doc }), {});
      if (data && Buffer.isBuffer(data) && data.length) return { buffer: data, contentType: 'image/webp' };
    }
    // Превью документа: самый большой доступный размер.
    const thumbs = (doc.thumbs ?? []).filter((t): t is Api.PhotoSize => t instanceof Api.PhotoSize);
    const cached = (doc.thumbs ?? []).find((t): t is Api.PhotoCachedSize => t instanceof Api.PhotoCachedSize);
    if (thumbs.length) {
      const best = thumbs.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
      const data = await client.downloadFile(
        new Api.InputDocumentFileLocation({ id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: best.type }),
        { dcId: doc.dcId },
      );
      if (data && Buffer.isBuffer(data) && data.length) return { buffer: data, contentType: 'image/webp' };
    }
    if (cached?.bytes?.length) return { buffer: Buffer.from(cached.bytes), contentType: 'image/webp' };
    return null;
  }

  /** Сохранить готовую сессию (CLI-скрипт первичной авторизации). */
  async saveSession(session: string) {
    const rec = await this.record();
    await this.prisma.giftAccountSession.update({
      where: { id: rec.id },
      data: { sessionEnc: encryptAesGcm(session, this.key), status: 'DISCONNECTED', lastError: null },
    });
  }

  /** Отмена начатого входа (код не пришёл, ошибся номером). */
  async cancelLogin() {
    if (this.pendingAuth) await closeClient(this.pendingAuth.client);
    this.pendingAuth = null;
    const rec = await this.record();
    if (rec.status === 'AUTH_CODE' || rec.status === 'AUTH_PASSWORD') await this.prisma.giftAccountSession.update({ where: { id: rec.id }, data: { status: rec.sessionEnc ? 'DISCONNECTED' : 'DISCONNECTED' } });
    if (rec.sessionEnc) void this.connect().catch(() => undefined);
  }

  async logout(revoke: boolean) {
    if (revoke && this.client?.connected) await this.client.invoke(new Api.auth.LogOut()).catch(() => undefined);
    await this.disconnectClient();
    const rec = await this.record();
    await this.prisma.giftAccountSession.update({ where: { id: rec.id }, data: { sessionEnc: null, status: 'DISCONNECTED', username: null, telegramUserId: null } });
  }

  // ------------------------------------------------------------ Баланс и каталог

  static starsToNumber(v: unknown): number {
    if (v === null || v === undefined) return 0;
    if (typeof v === 'number') return v;
    const amount = (v as { amount?: unknown }).amount;
    if (amount !== undefined) return Number(String(amount));
    return Number(String(v));
  }

  async refreshBalance(): Promise<number> {
    const client = this.requireClient();
    const status = await withTimeout(client.invoke(new Api.payments.GetStarsStatus({ peer: new Api.InputPeerSelf() })), 30_000);
    const balance = GiftAccountService.starsToNumber(status.balance);
    const rec = await this.record();
    await this.prisma.giftAccountSession.update({ where: { id: rec.id }, data: { starsBalance: balance, balanceAt: new Date() } });
    return balance;
  }

  async catalog(force = false): Promise<CatalogGift[]> {
    if (!force && this.catalogCache && Date.now() - this.catalogCache.at < 10 * 60_000) return this.catalogCache.gifts;
    const client = this.requireClient();
    const res = await withTimeout(client.invoke(new Api.payments.GetStarGifts({ hash: 0 })), 30_000);
    if (!(res instanceof Api.payments.StarGifts)) return this.catalogCache?.gifts ?? [];
    const gifts: CatalogGift[] = res.gifts
      .filter((g): g is Api.StarGift => g instanceof Api.StarGift)
      .map((g) => {
        const sticker = g.sticker instanceof Api.Document ? g.sticker : null;
        const alt = sticker?.attributes.find((a): a is Api.DocumentAttributeSticker => a instanceof Api.DocumentAttributeSticker)?.alt ?? null;
        return {
          id: g.id.toString(),
          stars: Number(g.stars.toString()),
          limited: Boolean(g.limited),
          soldOut: Boolean(g.soldOut),
          remains: g.availabilityRemains ?? null,
          total: g.availabilityTotal ?? null,
          emoji: alt,
        };
      });
    this.catalogCache = { at: Date.now(), gifts };
    return gifts;
  }

  // ------------------------------------------------------------ Отправка

  /** Резолв получателя: username → сохранённый access_hash → кеш сущностей клиента. */
  async resolvePeer(user: User): Promise<Api.TypeInputPeer> {
    const client = this.requireClient();
    if (user.username) {
      try {
        const r = await client.invoke(new Api.contacts.ResolveUsername({ username: user.username }));
        const u = r.users.find((x): x is Api.User => x instanceof Api.User && x.id.toString() === user.telegramId);
        if (u?.accessHash) return new Api.InputPeerUser({ userId: u.id, accessHash: u.accessHash });
      } catch (err) {
        const e = normalizeMtError(err);
        if (e.code === 'FLOOD_WAIT') throw err;
      }
    }
    if (user.giftAccessHash) {
      return new Api.InputPeerUser({ userId: bigInt(user.telegramId), accessHash: bigInt(user.giftAccessHash) });
    }
    try {
      return await client.getInputEntity(bigInt(user.telegramId));
    } catch {
      throw Object.assign(new Error('PEER_UNRESOLVED'), { errorMessage: 'PEER_UNRESOLVED' });
    }
  }

  /**
   * Отправка подарка из каталога за Stars со своего баланса:
   * payments.getPaymentForm(inputInvoiceStarGift) → payments.sendStarsForm.
   */
  async sendGift(user: User, giftId: string, opts: { message?: string; hideName?: boolean }): Promise<{ stars: number }> {
    const client = this.requireClient();
    const peer = await this.resolvePeer(user);
    const invoice = new Api.InputInvoiceStarGift({
      peer,
      giftId: bigInt(giftId),
      hideName: opts.hideName || undefined,
      message: opts.message ? new Api.TextWithEntities({ text: opts.message.slice(0, 120), entities: [] }) : undefined,
    });
    const form = await client.invoke(new Api.payments.GetPaymentForm({ invoice }));
    if (!(form instanceof Api.payments.PaymentFormStarGift)) {
      throw Object.assign(new Error('STARGIFT_FORM_UNEXPECTED'), { errorMessage: 'STARGIFT_FORM_UNEXPECTED' });
    }
    const stars = form.invoice.prices.reduce((a, p) => a + Number(p.amount.toString()), 0);
    await client.invoke(new Api.payments.SendStarsForm({ formId: form.formId, invoice }));
    this.catalogCache = null;
    return { stars };
  }

  /** Найти NFT (коллекционный подарок) среди подарков аккаунта по slug и номеру. */
  async findOwnedNft(slug: string, num: number): Promise<OwnedNft | null> {
    const client = this.requireClient();
    let offset = '';
    for (let page = 0; page < 20; page++) {
      const r = await client.invoke(new Api.payments.GetSavedStarGifts({ peer: new Api.InputPeerSelf(), offset, limit: 100 }));
      const list: SavedNft[] = r.gifts.map((g) => {
        const u = g.gift instanceof Api.StarGiftUnique ? g.gift : null;
        return {
          slug: u ? u.slug : null,
          num: u ? u.num : null,
          msgId: g.msgId ?? null,
          transferStars: g.transferStars ? Number(g.transferStars.toString()) : 0,
          // В gramjs 2.26.22 у SavedStarGift нет canTransferAt: запрет передачи придёт ошибкой STARGIFT_TRANSFER_TOO_EARLY_<сек>.
          canTransferAt: null,
        };
      });
      const hit = pickOwnedNft(list, slug, num);
      if (hit) return hit;
      if (!r.nextOffset) break;
      offset = r.nextOffset;
    }
    return null;
  }

  /**
   * Передать NFT с аккаунта игроку. Нет на аккаунте → NFT_NOT_OWNED; передача ещё запрещена → NFT_TRANSFER_COOLDOWN <сек>.
   * Платная передача — через форму оплаты Stars, как sendGift.
   */
  async transferNft(user: User, slug: string, num: number): Promise<{ stars: number }> {
    const client = this.requireClient();
    const owned = await this.findOwnedNft(slug, num);
    if (!owned) throw Object.assign(new Error('NFT_NOT_OWNED'), { errorMessage: 'NFT_NOT_OWNED' });
    const wait = cooldownSeconds(owned.canTransferAt);
    if (wait > 0) throw Object.assign(new Error(`NFT_TRANSFER_COOLDOWN ${wait}`), { errorMessage: `NFT_TRANSFER_COOLDOWN ${wait}` });
    const peer = await this.resolvePeer(user);
    const stargift = new Api.InputSavedStarGiftUser({ msgId: owned.msgId });
    if (owned.transferStars > 0) {
      const invoice = new Api.InputInvoiceStarGiftTransfer({ stargift, toId: peer });
      const form = await client.invoke(new Api.payments.GetPaymentForm({ invoice }));
      await client.invoke(new Api.payments.SendStarsForm({ formId: (form as unknown as { formId: bigInt.BigInteger }).formId, invoice }));
    } else {
      await client.invoke(new Api.payments.TransferStarGift({ stargift, toId: peer }));
    }
    return { stars: owned.transferStars };
  }

  /** Ждать подключения (для очереди после рестарта). */
  async waitConnected(timeoutMs: number) {
    const until = Date.now() + timeoutMs;
    while (!this.connected && Date.now() < until && !this.stopped) await sleep(500);
    return this.connected;
  }
}
