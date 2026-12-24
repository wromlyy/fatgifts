import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCircle, Megaphone, ShareNetwork, ShieldCheck, Trophy, UsersThree } from '@phosphor-icons/react';
import type { GiveawayDetailDto, GiveawayDto, GiveawayJoinResultDto, GiveawayPrizeDto } from '@fw/shared';
import { GlassButton, Skeleton } from '../ui/glass';
import { EmptyState, NftAttrs, PrizeImage, ScreenHeader, StarIcon } from '../ui/common';
import { setMe, useGiveaway, useGiveaways, useMe, useNow } from '../hooks';
import { ApiError, get, post, randomKey } from '../lib/api';
import { haptic, openInvoice, openTgLink, tg } from '../lib/tg';
import { plural } from '../lib/format';
import { errorText, guarded, useApp } from '../store';
import { renderRich, TgEmoji } from '../ui/rich';
import { giveawayShareLink, parseTgHtml, tgPlainText, type MeDto } from '@fw/shared';

type Filter = 'active' | 'mine' | 'done';

const plainTitle = (html: string) => tgPlainText(parseTgHtml(html));

/** Иконка приза: подарок из каталога, премиум-эмодзи произвольного приза, иначе — подарок/звезда. */
function PrizeIcon({ p, size }: { p: { prize: GiveawayPrizeDto['prize']; customName: string | null; customEmojiId: string | null; coins: number }; size: number }) {
  if (p.prize && !p.customName && !p.customEmojiId) return <PrizeImage prize={p.prize} size={size} />;
  if (p.customEmojiId) return <span className="grid shrink-0 place-items-center rounded-[12px] bg-[rgba(51,144,236,0.16)]" style={{ width: size, height: size }}><TgEmoji id={p.customEmojiId} alt="🎁" size={size * 0.66} /></span>;
  if (p.customName) return <span className="grid shrink-0 place-items-center rounded-[12px] bg-[rgba(51,144,236,0.16)]" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden>🎁</span>;
  return <span className="grid shrink-0 place-items-center" style={{ width: size, height: size }}><StarIcon size={size * 0.68} /></span>;
}

/** Вкладка «Розыгрыши»: список (активные / мои / итоги) и карточка розыгрыша. */
export function GiveawaysScreen() {
  const giveawayId = useApp((s) => s.giveawayId);
  return giveawayId ? <GiveawayDetail id={giveawayId} /> : <GiveawayList />;
}

function GiveawayList() {
  const me = useMe().data;
  const list = useGiveaways();
  const open = useApp((s) => s.openGiveaway);
  const [filter, setFilter] = useState<Filter>('active');
  const all = list.data ?? [];
  const items = all.filter((g) => (filter === 'active' ? g.status === 'ACTIVE' || g.status === 'SCHEDULED' : filter === 'mine' ? g.joined : g.status === 'FINISHED'));
  const counts = { active: all.filter((g) => g.status === 'ACTIVE').length, mine: all.filter((g) => g.joined).length };
  return (
    <>
      <ScreenHeader title="Розыгрыши" coins={me?.coins} />
      <div className="seg-ctl mb-3" role="group" aria-label="Фильтр розыгрышей">
        <button type="button" aria-pressed={filter === 'active'} onClick={() => setFilter('active')}>Активные{counts.active ? ` · ${counts.active}` : ''}</button>
        <button type="button" aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')}>Мои{counts.mine ? ` · ${counts.mine}` : ''}</button>
        <button type="button" aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>Итоги</button>
      </div>
      {list.isLoading && <Skeleton className="h-[300px] w-full" />}
      {list.data && items.length === 0 && (
        <div className="section">
          <EmptyState title={filter === 'mine' ? 'Вы пока нигде не участвуете' : filter === 'done' ? 'Итогов пока нет' : 'Сейчас розыгрышей нет'} text="Новые розыгрыши появятся здесь — бот пришлёт уведомление" />
        </div>
      )}
      <div className="grid gap-2.5">
        {items.map((g, i) => (i === 0 && filter === 'active' ? <FeaturedCard key={g.id} g={g} onOpen={() => open(g.id)} /> : <RowCard key={g.id} g={g} onOpen={() => open(g.id)} />))}
      </div>
    </>
  );
}

export function ConditionChips({ g, small }: { g: Pick<GiveawayDto, 'conditions'>; small?: boolean }) {
  const c = g.conditions;
  const cls = small ? '!h-6 !px-2 !text-[12px]' : '';
  return (
    <div className="flex flex-wrap gap-1.5">
      {c.fee ? (
        <span className={`cond cond-fee ${cls}`}><StarIcon size={12} />{c.fee.amount}{c.fee.currency === 'COINS' ? ' звёзд' : ' Stars'}</span>
      ) : (
        <span className={`cond cond-free ${cls}`}><Check size={13} weight="bold" />Бесплатно</span>
      )}
      {c.channels.slice(0, 2).map((ch) => <span key={ch.chatId} className={`cond cond-sub ${cls}`}><Megaphone size={13} />{ch.chatId.startsWith('@') ? ch.chatId : ch.title}</span>)}
      {c.channels.length > 2 && <span className={`cond cond-sub ${cls}`}>+{c.channels.length - 2}</span>}
      {c.inviteFriends > 0 && <span className={`cond cond-ref ${cls}`}><UsersThree size={13} />{c.inviteFriends} {plural(c.inviteFriends, 'друг', 'друга', 'друзей')}</span>}
      {c.spins > 0 && <span className={`cond ${cls}`}>{c.spins} {plural(c.spins, 'прокрут', 'прокрута', 'прокрутов')}</span>}
    </div>
  );
}

const isMp4 = (url: string | null) => Boolean(url && /\.mp4(\?|$)/i.test(url));
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function Media({ g, height, autoPlay = true }: { g: Pick<GiveawayDto, 'mediaUrl' | 'mediaType' | 'prizes' | 'title' | 'nft'>; height: number; autoPlay?: boolean }) {
  const top = g.prizes[0]?.prize;
  const poster = g.nft?.posterUrl ?? undefined;
  // Анимация NFT — MP4 (mediaType GIF): играет как GIF; при «уменьшить движение» — постер.
  if (g.mediaUrl && isMp4(g.mediaUrl) && reducedMotion() && poster) {
    return <div className="gw-media" style={{ height }}><img src={poster} alt={plainTitle(g.title)} loading="lazy" /></div>;
  }
  return (
    <div className="gw-media" style={{ height }}>
      {g.mediaUrl && (g.mediaType === 'VIDEO' || isMp4(g.mediaUrl)) ? (
        <video src={g.mediaUrl} poster={poster} autoPlay={autoPlay} muted loop playsInline preload="metadata" aria-label={plainTitle(g.title)} />
      ) : g.mediaUrl ? (
        <img src={g.mediaUrl} alt={plainTitle(g.title)} loading="lazy" />
      ) : g.prizes[0]?.customEmojiId ? (
        <div className="absolute inset-0 grid place-items-center"><TgEmoji id={g.prizes[0].customEmojiId} alt="🎁" size={height * 0.62} /></div>
      ) : top ? (
        <div className="absolute inset-0 grid place-items-center">
          <img src={top.imageUrl} alt={top.name} className="gift-img float" style={{ width: height * 0.62, height: height * 0.62 }} />
        </div>
      ) : (
        <div className="absolute inset-0 grid place-items-center text-white/80"><Trophy size={height * 0.4} weight="fill" /></div>
      )}
    </div>
  );
}

function statusBadge(g: GiveawayDto, now: number) {
  if (g.status === 'FINISHED') return 'Итоги подведены';
  if (g.status === 'SCHEDULED') return g.startsAt ? `Старт ${new Date(g.startsAt).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Скоро';
  if (g.finishMode === 'PARTICIPANTS' && g.maxParticipants) return `Идёт · ${g.entriesCount}/${g.maxParticipants}`;
  if (!g.endsAt) return 'Идёт';
  const left = new Date(g.endsAt).getTime() - now;
  const d = Math.floor(left / 86_400_000), h = Math.floor(left / 3_600_000) % 24, m = Math.floor(left / 60_000) % 60;
  return left <= 0 ? 'Подводим итоги' : `Идёт · ${d > 0 ? `${d} д ${h} ч` : h > 0 ? `${h} ч ${m} мин` : `${m} мин`}`;
}

function FeaturedCard({ g, onOpen }: { g: GiveawayDto; onOpen(): void }) {
  const now = useNow(30_000);
  return (
    <button type="button" onClick={onOpen} className="section block w-full text-left">
      <div className="relative">
        <Media g={g} height={176} />
        {g.mediaType === 'GIF' && <span className="gw-badge left-2.5">GIF</span>}
        <span className="gw-badge right-2.5">{g.status === 'ACTIVE' && <span className="live-dot !shadow-none" />}{statusBadge(g, now)}</span>
      </div>
      <div className="p-4">
        <h3 className="text-[19px] font-bold leading-tight">{renderRich(g.title)}</h3>
        <PrizeLine prizes={g.prizes} winners={g.winnersCount} />
        <div className="mt-3"><ConditionChips g={g} /></div>
        <div className="mt-3.5 flex items-center gap-2.5">
          <span className="text-[13px] leading-tight text-muted"><b className="block text-[15px] text-ink tabular">{g.entriesCount.toLocaleString('ru-RU')}</b>{plural(g.entriesCount, 'участник', 'участника', 'участников')}</span>
          {g.joined ? <span className="pill pill-green ml-auto !py-1.5 !text-[14px]"><CheckCircle size={15} weight="fill" />Вы участвуете</span> : <span className="btn btn-primary ml-auto min-h-[44px] rounded-full px-4 text-[15px]">Участвовать</span>}
        </div>
      </div>
    </button>
  );
}

function PrizeLine({ prizes, winners }: { prizes: GiveawayPrizeDto[]; winners: number }) {
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1 text-[14px] text-muted">
      {prizes.slice(0, 3).map((p, i) => (
        <span key={`${p.placeFrom}-${i}`} className="inline-flex items-center gap-1">
          {i > 0 && <span>,</span>}
          {p.customEmojiId && <TgEmoji id={p.customEmojiId} alt="🎁" size="1.15em" />}
          <span>{p.name}{p.placeTo > p.placeFrom ? ` ×${p.placeTo - p.placeFrom + 1}` : ''}</span>
        </span>
      ))}
      {prizes.length > 3 && <span>…</span>}
      <span>· {winners} {plural(winners, 'победитель', 'победителя', 'победителей')}</span>
    </p>
  );
}

function RowCard({ g, onOpen }: { g: GiveawayDto; onOpen(): void }) {
  const now = useNow(30_000);
  const top = g.prizes[0];
  return (
    <button type="button" onClick={onOpen} className="section grid w-full grid-cols-[64px_1fr] items-center gap-3 p-2.5 pr-3 text-left">
      <div className="overflow-hidden rounded-[12px]">
        {g.nft?.posterUrl ? <img src={g.nft.posterUrl} alt="" className="h-16 w-16 object-cover" /> : g.mediaUrl && g.mediaType !== 'VIDEO' && !isMp4(g.mediaUrl) ? <img src={g.mediaUrl} alt="" className="h-16 w-16 object-cover" /> : top ? <PrizeIcon p={top} size={64} /> : <div className="grid h-16 w-16 place-items-center bg-[#2c2c2e]"><StarIcon size={30} /></div>}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[16px] font-semibold">{renderRich(g.title)}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
          {statusBadge(g, now)}
          {g.joined && <span className="inline-flex items-center gap-1 font-semibold text-[#34c759]"><Check size={13} weight="bold" />{g.myPlace ? `место ${g.myPlace}` : 'вы участвуете'}</span>}
        </div>
        <div className="mt-1.5"><ConditionChips g={g} small /></div>
      </div>
    </button>
  );
}

// ================================================================ Карточка

function GiveawayDetail({ id }: { id: string }) {
  const q = useGiveaway(id);
  const qc = useQueryClient();
  const open = useApp((s) => s.openGiveaway);
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const me = useMe().data;
  const g = q.data;
  /** Игрок нажал «Участвовать», но нужно было подписаться: после возврата в приложение вступаем сами. */
  const pendingJoin = useRef(false);

  // Кнопка «Назад» Telegram.
  useEffect(() => {
    const back = () => open(null);
    tg?.BackButton?.show();
    tg?.BackButton?.onClick(back);
    return () => {
      tg?.BackButton?.offClick(back);
      tg?.BackButton?.hide();
    };
  }, [open]);

  const refresh = async (force = false) => {
    const d = await get<GiveawayDetailDto>(`/giveaways/${id}${force ? '?check=1' : ''}`);
    qc.setQueryData(['giveaway', id], d);
    qc.invalidateQueries({ queryKey: ['giveaways'] });
    return d;
  };

  const join = async () => {
    setBusy(true);
    try {
      const r = await guarded(() => post<GiveawayJoinResultDto>(`/giveaways/${id}/join`, { key: randomKey() }));
      qc.setQueryData(['giveaway', id], r.giveaway);
      if (r.invoice) {
        const status = await openInvoice(r.invoice.link);
        if (status === 'paid') {
          toast('Оплата прошла — засчитываем участие', 'success');
          for (let i = 0; i < 10; i++) {
            const d = await refresh().catch(() => null);
            if (d?.joined) break;
            await new Promise((res) => setTimeout(res, 1200));
          }
        }
      }
      const d = r.invoice ? qc.getQueryData<GiveawayDetailDto>(['giveaway', id]) : r.giveaway;
      if (d?.joined) {
        haptic.success();
        toast(`Вы в игре! Билет №${d.ticket}`, 'success');
        void get<MeDto>('/auth/me').then(setMe).catch(() => undefined);
      }
      qc.invalidateQueries({ queryKey: ['giveaways'] });
    } catch (err) {
      haptic.error();
      if (err instanceof ApiError && err.code === 'CONDITIONS') await refresh(true).catch(() => undefined);
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  // Вернулся из канала (приложение снова видно) — перепроверяем условия; если всё выполнено и игрок
  // уже нажимал «Участвовать», вступаем автоматически.
  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState !== 'visible') return;
      const cur = qc.getQueryData<GiveawayDetailDto>(['giveaway', id]);
      if (!cur || cur.joined || cur.status !== 'ACTIVE' || !cur.checks.length) return;
      void refresh(true)
        .then((d) => {
          if (d.ready && pendingJoin.current) {
            pendingJoin.current = false;
            void join();
          } else if (d.ready) haptic.success();
        })
        .catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    return () => {
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Главная кнопка: если условия выполнены — участвуем, иначе ведём к первому невыполненному шагу. */
  const primary = () => {
    if (!g) return;
    if (g.ready) return void join();
    const next = g.checks.find((c) => !c.done && c.key !== 'fee');
    if (next?.key === 'channel' && next.link) {
      pendingJoin.current = true;
      openTgLink(next.link);
      toast('Подпишитесь и вернитесь — участие засчитаем сами', 'info');
      return;
    }
    if (next?.key === 'captcha') return void useApp.getState().requestCaptcha('ONBOARDING').then(async (ok) => { if (ok) await refresh(true); });
    if (next?.key === 'friends') return openTgLink(`https://t.me/share/url?url=${encodeURIComponent(me?.refLink ?? '')}&text=${encodeURIComponent('Крути колесо и забирай подарки Telegram')}`);
    if (next?.key === 'spins') return useApp.getState().setTab('wheel');
    document.getElementById('gw-conds')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const recheck = async () => {
    setChecking(true);
    try {
      const d = await refresh(true);
      if (d.ready) haptic.success();
      else haptic.warning();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setChecking(false);
    }
  };

  if (!g) {
    return (
      <div aria-busy="true">
        <BackLink onBack={() => open(null)} />
        {q.isError ? <div className="section"><EmptyState title="Розыгрыш не найден" text="Возможно, он уже удалён" /></div> : <Skeleton className="h-[420px] w-full" />}
      </div>
    );
  }

  const fee = g.conditions.fee;
  const share = () => openTgLink(`https://t.me/share/url?url=${encodeURIComponent(g.shareLink ?? giveawayShareLink(me?.refLink ?? window.location.href, g.id))}&text=${encodeURIComponent(plainTitle(g.title))}`);
  const done = g.checks.filter((c) => c.done).length;
  const open_ = g.status === 'ACTIVE';

  return (
    <div style={{ paddingBottom: open_ && !g.joined ? 96 : 0 }}>
      <BackLink onBack={() => open(null)} />
      <div className="section">
        <div className="relative">
          <Media g={g} height={240} />
          <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/85 to-transparent" aria-hidden />
          <h2 className="absolute inset-x-4 bottom-3 text-[24px] font-extrabold leading-tight tracking-tight">{renderRich(g.title)}</h2>
        </div>
      </div>

      {g.status === 'FINISHED' ? <Results g={g} /> : <Countdown g={g} />}

      <div className="sec-hd"><h2>Призы</h2><span>{g.winnersCount} {plural(g.winnersCount, 'победитель', 'победителя', 'победителей')}</span></div>
      <div className="section">
        {g.prizes.map((p) => (
          <div key={p.placeFrom} className="cell" style={{ gridTemplateColumns: 'auto 44px 1fr auto' }}>
            <span className={`place${p.placeFrom <= 3 ? ` place-${p.placeFrom}` : ''}`}>{p.placeTo > p.placeFrom ? `${p.placeFrom}–${p.placeTo}` : p.placeFrom}</span>
            <PrizeIcon p={p} size={44} />
            <span><span className="t">{p.customName ?? (p.prize ? p.prize.name : `${p.coins} звёзд на баланс`)}</span><span className="s">{p.placeTo - p.placeFrom + 1} {plural(p.placeTo - p.placeFrom + 1, 'победитель', 'победителя', 'победителей')}</span></span>
            {p.prize && p.prize.coinValue > 0 && <span className="inline-flex items-center gap-1 text-[14px] font-semibold text-[var(--star-text)]"><StarIcon size={13} />{p.prize.coinValue}</span>}
              {p.prize?.nft && !p.customName && <NftAttrs nft={p.prize.nft} className="col-span-full mt-1" />}
          </div>
        ))}
      </div>

      {open_ && !g.joined && g.checks.length > 0 && (
        <>
          <div className="sec-hd" id="gw-conds"><h2>Условия</h2><span>{done} из {g.checks.length}</span></div>
          <div className="section">
            <div className="mx-4 mb-1 mt-3.5 h-1 overflow-hidden rounded bg-[#3a3a3c]" role="progressbar" aria-valuemin={0} aria-valuemax={g.checks.length} aria-valuenow={done} aria-label="Выполнено условий">
              <i className="block h-full rounded bg-[#34c759]" style={{ width: `${(done / g.checks.length) * 100}%` }} />
            </div>
            {g.checks.map((c, i) => (
              <div key={`${c.key}-${i}`} className="cell" style={{ gridTemplateColumns: '30px 1fr auto' }}>
                <span className={`ck-st ${c.done ? 'ck-done' : ''}`}>{c.done && <Check size={14} weight="bold" />}</span>
                <span>
                  <span className={`t ${c.done ? 'text-muted' : ''}`}>{c.title}</span>
                  {(c.hint || c.target) && <span className="s">{c.target ? `${c.progress ?? 0} из ${c.target}` : ''}{c.target && c.hint ? ' · ' : ''}{!c.done ? c.hint : ''}</span>}
                </span>
                {c.key === 'channel' && !c.done && c.link ? (
                  <button type="button" className="btn btn-tint min-h-[44px] rounded-full px-4 text-[15px]" onClick={() => openTgLink(c.link!)}>Открыть</button>
                ) : c.key === 'fee' && fee ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--star-text)]"><StarIcon size={15} />{fee.amount}</span>
                ) : <span />}
              </div>
            ))}
          </div>
          <button type="button" onClick={recheck} disabled={checking} className="mx-auto mt-2 flex min-h-[44px] items-center gap-1.5 text-[15px] text-[var(--link)]">
            {checking ? 'Проверяем…' : 'Проверить выполнение'}
          </button>
        </>
      )}

      {g.joined && g.status !== 'FINISHED' && (
        <div className="section mt-3 flex items-center gap-3 p-4">
          <span className="sq sq-green"><CheckCircle size={20} weight="fill" /></span>
          <span><b className="block">Вы участвуете · билет №{g.ticket}</b><span className="text-[14px] text-muted">Итоги придут сообщением от бота</span></span>
        </div>
      )}

      {g.description && (
        <>
          <div className="sec-hd"><h2>О розыгрыше</h2></div>
          <div className="section whitespace-pre-line px-4 py-3.5 text-[15px] leading-relaxed">{renderRich(g.description)}</div>
        </>
      )}
      <p className="foot-note flex items-start gap-1.5"><ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden />Честный выбор: ключ розыгрыша зафиксирован до старта, после итогов его может проверить любой.</p>
      <button type="button" onClick={share} className="mx-auto mt-2 flex min-h-[44px] items-center gap-1.5 text-[15px] text-[var(--link)]"><ShareNetwork size={16} />Поделиться</button>

      {open_ && !g.joined && (
        <div className="fixed inset-x-0 z-40 mx-auto max-w-[540px] px-4" style={{ bottom: 'calc(var(--safe-bottom) + 12px)' }}>
          <GlassButton variant="gold" size="lg" className="w-full shadow-[0_10px_30px_rgba(0,0,0,0.6)]" disabled={busy} onClick={primary}>
            {busy ? 'Подождите…' : !g.ready ? nextStepLabel(g) : fee ? <>Участвовать за <StarIcon size={17} /> {fee.amount}{fee.currency === 'COINS' ? ' звёзд' : ''}</> : 'Участвовать бесплатно'}
          </GlassButton>
        </div>
      )}
    </div>
  );
}

/** Подпись главной кнопки по первому невыполненному условию. */
function nextStepLabel(g: GiveawayDetailDto): string {
  const next = g.checks.find((c) => !c.done && c.key !== 'fee');
  if (!next) return 'Участвовать';
  if (next.key === 'channel') return `Подписаться и участвовать`;
  if (next.key === 'captcha') return 'Пройти проверку';
  if (next.key === 'friends') return `Пригласить друзей · ${next.progress ?? 0}/${next.target ?? 0}`;
  if (next.key === 'spins') return `Сделать прокруты · ${next.progress ?? 0}/${next.target ?? 0}`;
  return 'Выполните условия';
}

function BackLink({ onBack }: { onBack(): void }) {
  return (
    <button type="button" onClick={onBack} className="mb-2 flex min-h-[44px] items-center gap-1 text-[17px] text-[var(--link)]">
      <ArrowLeft size={20} aria-hidden />Розыгрыши
    </button>
  );
}

function Countdown({ g }: { g: GiveawayDetailDto }) {
  const now = useNow();
  const target = g.status === 'SCHEDULED' ? g.startsAt : g.endsAt;
  if (!target || g.finishMode !== 'DATE') {
    return (
      <div className="section mt-3 px-4 py-3 text-[15px]">
        {g.finishMode === 'PARTICIPANTS' && g.maxParticipants ? <>Итоги — когда соберётся <b>{g.maxParticipants}</b> участников · сейчас <b className="tabular">{g.entriesCount}</b></> : <>Участников: <b className="tabular">{g.entriesCount}</b>. Итоги подведёт администратор.</>}
      </div>
    );
  }
  const l = Math.max(0, new Date(target).getTime() - now);
  const parts = [[Math.floor(l / 86_400_000), 'дн'], [Math.floor(l / 3_600_000) % 24, 'ч'], [Math.floor(l / 60_000) % 60, 'мин'], [Math.floor(l / 1000) % 60, 'сек']] as const;
  return (
    <>
      <div className="countdown mt-3" aria-label={g.status === 'SCHEDULED' ? 'До старта' : 'До итогов'}>
        {parts.map(([v, u]) => <div key={u}><b className="tabular">{String(v).padStart(2, '0')}</b><span>{u}</span></div>)}
      </div>
      <p className="mx-1 mt-2 flex justify-between text-[13px] text-muted">
        <span>{g.status === 'SCHEDULED' ? 'до старта' : 'до итогов'}</span>
        <span><b className="tabular text-[var(--link)]">{g.entriesCount.toLocaleString('ru-RU')}</b> {plural(g.entriesCount, 'участник', 'участника', 'участников')}</span>
      </p>
    </>
  );
}

function Results({ g }: { g: GiveawayDetailDto }) {
  const setTab = useApp((s) => s.setTab);
  const mine = g.winners.find((w) => w.me);
  return (
    <>
      {mine && (
        <div className="section mt-3 p-4 text-center" style={{ background: 'radial-gradient(circle at 50% 0%, rgba(52,199,89,0.35), transparent 70%), #1c1c1e' }}>
          {mine.prize && !mine.customEmojiId && <PrizeImage prize={mine.prize} size={110} glow className="mx-auto" />}
          {mine.prize?.nft && <NftAttrs nft={mine.prize.nft} className="mx-auto mt-2 max-w-[280px]" />}
          {(!mine.prize || mine.customEmojiId) && <span className="mx-auto grid h-[110px] w-[110px] place-items-center"><PrizeIcon p={mine} size={96} /></span>}
          <p className="mt-2 text-[22px] font-bold">Вы выиграли: {mine.customName ?? (mine.prize ? mine.prize.name : `${mine.coins} звёзд`)}!</p>
          <p className="text-[14px] text-[#e5e5ea]">Место {mine.place} · {mine.prize ? 'подарок уже в инвентаре' : mine.customName ? 'администратор свяжется с вами, чтобы передать приз' : 'звёзды на балансе'}</p>
          {mine.prize && <GlassButton variant="gold" className="mt-3 w-full" onClick={() => setTab('inventory')}>Открыть инвентарь</GlassButton>}
        </div>
      )}
      <div className="sec-hd"><h2>Победители</h2><span>{g.winners.length} из {g.entriesCount}</span></div>
      <div className="section">
        {g.winners.length === 0 && <EmptyState title="Победителей нет" text="Никто не выполнил условия до конца" />}
        {g.winners.slice(0, 50).map((w) => (
          <div key={w.place} className={`cell ${w.me ? 'bg-[rgba(52,199,89,0.1)]' : ''}`} style={{ gridTemplateColumns: 'auto 40px 1fr' }}>
            <span className={`place${w.place <= 3 ? ` place-${w.place}` : ''}`}>{w.place}</span>
            <PrizeIcon p={w} size={40} />
            <span><span className="t">{w.me ? 'Вы' : w.maskedName}</span><span className="s">{w.customName ?? (w.prize ? w.prize.name : `${w.coins} звёзд`)}</span></span>
          </div>
        ))}
      </div>
      {g.seed && (
        <div className="section mt-3 px-4 py-3">
          <p className="text-[14px] font-semibold">Проверка честности</p>
          <p className="mono mt-1">ключ: {g.seed}</p>
          <p className="mono">sha256: {g.seedHash}</p>
          <p className="mt-1 text-[12px] text-muted">Места = билеты, отсортированные по sha256(«ключ:номер билета»).</p>
        </div>
      )}
    </>
  );
}
