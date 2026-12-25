export const THROW_MS = 13000;
export const RESULT_MS = 8000;
export interface ArenaPlayer { name: string; photo: string | null; stake: number; mine: boolean }
export interface ArenaState {
  id: number;
  now: number;
  closes: number;
  fee: number;
  players: ArenaPlayer[];
  winner: number | null;
  history: { id: number; name: string; payout: number }[];
}
export function arenaPayout(total: number, fee: number) {
  return total - Math.round(total * fee / 100);
}
export function arenaWinner(players: { stake: number }[], ticket: number) {
  if (ticket < 0) throw new RangeError('ticket');
  const index = players.findIndex(p => (ticket -= p.stake) < 0);
  if (index < 0) throw new RangeError('ticket');
  return index;
}
