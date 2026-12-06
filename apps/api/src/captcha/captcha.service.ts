import { Injectable, Logger } from '@nestjs/common';
import type { Captcha, User } from '@prisma/client';
import { CaptchaChallengeDto, CaptchaKind, CaptchaTrigger, isOneOf } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { Errors } from '../common/errors';
import { hmacSha256, randomToken, safeEqualHex, sha256 } from '../common/crypto';
import { loadEnv } from '../config/env';
import { buttonOrder, GeneratedCaptcha, imageText, mathExpr, pickObject } from './captcha-render';
import { jwtSecret } from '../auth/auth.middleware';

export type CaptchaChannel = 'BOT' | 'WEBAPP';

export interface IssuedCaptcha {
  captcha: Captcha;
  token: string;
  generated: GeneratedCaptcha | null;
  dto: CaptchaChallengeDto;
}

export type VerifyResult =
  | { ok: true; captcha: Captcha }
  | { ok: false; reason: 'WRONG' | 'TOO_FAST' | 'EXPIRED' | 'NO_ATTEMPTS' | 'NOT_FOUND'; attemptsLeft: number; cooldownUntil?: Date };

/**
 * Капча: одноразовый токен привязан к userId, хранится только sha256 токена и
 * HMAC ответа. Ответ не быстрее minSolveMs. Провал (исчерпаны попытки) —
 * нарастающий кулдаун; после N провалов аккаунт помечается «подозрительный».
 */
@Injectable()
export class CaptchaService {
  private readonly logger = new Logger(CaptchaService.name);
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  private answerHash(captchaId: string, answer: string) {
    return hmacSha256(jwtSecret(), `captcha:${captchaId}:${answer.trim().toUpperCase()}`);
  }

  private generate(kind: string, length: number): GeneratedCaptcha {
    switch (kind) {
      case 'PICK_OBJECT':
        return pickObject();
      case 'MATH':
        return mathExpr();
      case 'BUTTON_ORDER':
        return buttonOrder();
      default:
        return imageText(length);
    }
  }

  turnstileEnabled() {
    return Boolean(this.env.TURNSTILE_SITE_KEY && this.env.TURNSTILE_SECRET);
  }

  async issue(user: User, trigger: CaptchaTrigger, channel: CaptchaChannel, opts: { kind?: string; noTurnstile?: boolean } = {}): Promise<IssuedCaptcha> {
    const cfg = await this.settings.get('captcha');
    if (user.captchaCooldownUntil && user.captchaCooldownUntil > new Date()) throw Errors.cooldown(user.captchaCooldownUntil);

    // Предыдущие незавершённые капчи этого пользователя аннулируются.
    await this.prisma.captcha.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: new Date() } });

    let kind = opts.kind && isOneOf(CaptchaKind, opts.kind) ? opts.kind : cfg.kind;
    if (channel === 'WEBAPP' && cfg.useTurnstile && this.turnstileEnabled() && !opts.kind && !opts.noTurnstile) kind = 'TURNSTILE';
    // В боте нельзя показать 6 картинок как варианты — заменяем на картинку-текст.
    if (channel === 'BOT' && kind === 'PICK_OBJECT') kind = 'IMAGE_TEXT';

    const generated = kind === 'TURNSTILE' ? null : this.generate(kind, cfg.length);
    const token = randomToken(24);
    const expiresAt = new Date(Date.now() + cfg.ttlSeconds * 1000);
    const publicData = generated
      ? { question: generated.question, options: generated.options?.map((o) => ({ id: o.id })), buttons: generated.buttons }
      : {};

    const created = await this.prisma.captcha.create({
      data: {
        userId: user.id,
        kind,
        trigger,
        channel,
        tokenHash: sha256(token),
        answerHash: 'pending',
        publicJson: JSON.stringify(publicData),
        attemptsLeft: cfg.attempts,
        minSolveMs: cfg.minSolveMs,
        expiresAt,
      },
    });
    const captcha = await this.prisma.captcha.update({
      where: { id: created.id },
      data: { answerHash: generated ? this.answerHash(created.id, generated.answer) : 'turnstile' },
    });

    const dto: CaptchaChallengeDto = {
      token,
      kind,
      image: generated?.image,
      question: generated?.question,
      options: generated?.options,
      buttons: generated?.buttons,
      attemptsLeft: captcha.attemptsLeft,
      expiresAt: expiresAt.toISOString(),
      turnstileSiteKey: kind === 'TURNSTILE' ? this.env.TURNSTILE_SITE_KEY : undefined,
    };
    return { captcha, token, generated, dto };
  }

  private async verifyTurnstile(response: string, ip?: string | null): Promise<boolean | null> {
    try {
      const body = new URLSearchParams({ secret: this.env.TURNSTILE_SECRET ?? '', response });
      if (ip) body.set('remoteip', ip);
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(5000) });
      const json = (await res.json()) as { success?: boolean };
      return Boolean(json.success);
    } catch (err) {
      this.logger.warn({ msg: 'turnstile verify unavailable, fallback to own captcha', error: String(err) });
      return null; // недоступен — фронт получит новую собственную капчу
    }
  }

  async verify(userId: string, token: string, answer: string, ip?: string | null): Promise<VerifyResult> {
    const captcha = await this.prisma.captcha.findUnique({ where: { tokenHash: sha256(token) } });
    if (!captcha || captcha.userId !== userId) return { ok: false, reason: 'NOT_FOUND', attemptsLeft: 0 };
    if (captcha.consumedAt) return { ok: false, reason: 'NO_ATTEMPTS', attemptsLeft: 0 };
    const now = new Date();
    const elapsedMs = now.getTime() - captcha.issuedAt.getTime();

    if (captcha.expiresAt <= now) {
      await this.prisma.captcha.update({ where: { id: captcha.id }, data: { consumedAt: now } });
      await this.logAttempt(captcha, false, elapsedMs, 'EXPIRED', ip);
      return { ok: false, reason: 'EXPIRED', attemptsLeft: 0 };
    }

    let correct: boolean;
    let reason: 'WRONG' | 'TOO_FAST' = 'WRONG';
    if (elapsedMs < captcha.minSolveMs) {
      correct = false;
      reason = 'TOO_FAST';
    } else if (captcha.kind === 'TURNSTILE') {
      const r = await this.verifyTurnstile(answer, ip);
      if (r === null) {
        await this.prisma.captcha.update({ where: { id: captcha.id }, data: { consumedAt: now } });
        return { ok: false, reason: 'EXPIRED', attemptsLeft: 0 };
      }
      correct = r;
    } else {
      correct = safeEqualHex(this.answerHash(captcha.id, answer), captcha.answerHash);
    }

    if (correct) {
      // Одноразовость: помечаем использованной атомарно.
      const res = await this.prisma.captcha.updateMany({ where: { id: captcha.id, consumedAt: null }, data: { consumedAt: now, solvedAt: now } });
      if (res.count === 0) return { ok: false, reason: 'NO_ATTEMPTS', attemptsLeft: 0 };
      await this.logAttempt(captcha, true, elapsedMs, null, ip);
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          captchaPassedAt: user.captchaPassedAt ?? now,
          captchaRequired: false,
          captchaFailStreak: 0,
          spinsSinceCaptcha: 0,
          captchaCooldownUntil: null,
        },
      });
      this.events.emit('captcha.passed', { userId, trigger: captcha.trigger });
      return { ok: true, captcha };
    }

    const left = Math.max(0, captcha.attemptsLeft - 1);
    await this.prisma.captcha.update({ where: { id: captcha.id }, data: { attemptsLeft: left, consumedAt: left === 0 ? now : null } });
    await this.logAttempt(captcha, false, elapsedMs, reason, ip);
    if (left > 0) return { ok: false, reason, attemptsLeft: left };

    // Провал капчи целиком: нарастающий кулдаун.
    const cfg = await this.settings.get('captcha');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const streak = user.captchaFailStreak + 1;
    const total = user.captchaFailTotal + 1;
    const cooldownSec = cfg.cooldownsSec[Math.min(streak - 1, cfg.cooldownsSec.length - 1)] ?? 60;
    const cooldownUntil = new Date(Date.now() + cooldownSec * 1000);
    const suspicious = total >= cfg.suspiciousAfterFails;
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        captchaFailStreak: streak,
        captchaFailTotal: total,
        captchaCooldownUntil: cooldownUntil,
        ...(suspicious && user.status === 'ACTIVE' ? { status: 'SUSPICIOUS' } : {}),
      },
    });
    await this.audit.event('CAPTCHA_FAILED', { trigger: captcha.trigger, streak, total, cooldownSec }, { userId, severity: suspicious ? 'WARN' : 'INFO' });
    this.events.emit('captcha.failed', { userId, failStreak: streak });
    return { ok: false, reason, attemptsLeft: 0, cooldownUntil };
  }

  private async logAttempt(c: Captcha, success: boolean, elapsedMs: number, reason: string | null, ip?: string | null) {
    await this.prisma.captchaAttempt.create({ data: { captchaId: c.id, userId: c.userId, success, elapsedMs, reason, ip: ip ?? null } });
  }

  /** Нужна ли повторная капча перед прокрутом (каждый N-й, быстрые прокруты). */
  async spinTrigger(user: User): Promise<CaptchaTrigger | null> {
    const cfg = await this.settings.get('captcha');
    if (user.captchaRequired) return 'SUSPICIOUS';
    if (cfg.everyNthSpin > 0 && user.spinsSinceCaptcha >= cfg.everyNthSpin) return 'EVERY_NTH_SPIN';
    const since = new Date(Date.now() - cfg.fastSpinsWindowSec * 1000);
    const recent = await this.prisma.spin.count({ where: { userId: user.id, createdAt: { gte: since } } });
    if (recent >= cfg.fastSpinsCount) return 'FAST_SPINS';
    return null;
  }
}
