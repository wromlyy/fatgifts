import { useEffect, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import type { FeedItemDto, GiveawayDetailDto, GiveawayDto, InventoryItemDto, MeDto, PrizeDto, ReferralInfoDto, SectorDto, StarPackageDto, TaskDto, WithdrawalDto } from '@fw/shared';
import { get } from './lib/api';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: false } },
});

/** Смещение серверного времени: таймеры считаются от него, а не от часов клиента. */
let serverOffset = 0;
export function setMe(me: MeDto) {
  serverOffset = new Date(me.serverTime).getTime() - Date.now();
  queryClient.setQueryData(['me'], me);
}
export const serverNow = () => Date.now() + serverOffset;

/** Баланс и крутки обновляются сами: каждые 20 с, при возврате в приложение и после действий. */
export const useMe = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['me'],
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const me = await get<MeDto>('/auth/me');
      setMe(me);
      return me;
    },
  });

export interface WheelData {
  sectors: SectorDto[];
  /** Режим «два колеса»: сектора премиум-колеса (null — премиум-крутки крутят обычное). */
  premiumSectors: SectorDto[] | null;
  wheels: { mode: 'SINGLE' | 'DUAL'; regularTitle: string; premiumTitle: string };
  packages: StarPackageDto[];
  banners: { id: string; title: string; description: string | null; bannerUrl: string | null; link: string | null; endsAt: string }[];
  rules: string;
}
export const useWheel = () => useQuery({ queryKey: ['wheel'], queryFn: () => get<WheelData>('/wheel'), staleTime: 60_000 });

export interface InventoryData {
  coins: number;
  items: InventoryItemDto[];
  catalog: PrizeDto[];
  coinsPerStar: number;
  coinsPerExchangeSpin: number;
}
export const useInventory = () => useQuery({ queryKey: ['inventory'], queryFn: () => get<InventoryData>('/inventory'), refetchInterval: 30_000, refetchOnWindowFocus: true });
export const useReferrals = () => useQuery({ queryKey: ['referrals'], queryFn: () => get<ReferralInfoDto>('/referrals') });
export const useTasks = () => useQuery({ queryKey: ['tasks'], queryFn: () => get<TaskDto[]>('/tasks') });
export const useFeed = () => useQuery({ queryKey: ['feed'], queryFn: () => get<FeedItemDto[]>('/feed'), staleTime: 10_000 });
export const useProfile = () =>
  useQuery({ queryKey: ['profile'], queryFn: () => get<{ me: MeDto; withdrawals: WithdrawalDto[]; giftWins: number }>('/profile') });
export const useGiveaways = () => useQuery({ queryKey: ['giveaways'], queryFn: () => get<GiveawayDto[]>('/giveaways'), staleTime: 20_000 });
export const useGiveaway = (id: string | null) =>
  useQuery({ enabled: Boolean(id), queryKey: ['giveaway', id], queryFn: () => get<GiveawayDetailDto>(`/giveaways/${id}`) });

/** Оптимистичная правка «me» (например, звёзды после обмена) с откатом при ошибке. */
export function patchMe(patch: (m: MeDto) => MeDto): () => void {
  const prev = queryClient.getQueryData<MeDto>(['me']);
  if (prev) queryClient.setQueryData(['me'], patch(prev));
  return () => prev && queryClient.setQueryData(['me'], prev);
}

/** Тикающее «сейчас» по серверному времени. */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
