// "Upcoming", "live" and "ended" are never stored. They are worked out from the times,
// so they can never be out of date.
export type Phase = 'DRAFT' | 'CANCELLED' | 'ARCHIVED' | 'UPCOMING' | 'LIVE' | 'ENDED';

export function phaseOf(a: { status: string; startsAt: Date | null; endsAt: Date | null }, now = new Date()): Phase {
  if (a.status !== 'PUBLISHED') return a.status as Phase;
  if (a.startsAt && now < a.startsAt) return 'UPCOMING';
  if (a.endsAt && now >= a.endsAt) return 'ENDED';
  return 'LIVE';
}
