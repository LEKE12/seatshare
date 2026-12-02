import { describe, expect, it, vi } from 'vitest';

// A paused driver may finish a trip already in progress (FI2), but may not start one.
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock('@/lib/auth/guards', () => ({
  requireActive: async () => { throw new Error('ACTIVE_ONLY'); },
  requireActiveOrPaused: async () => ({ userId: 'driver-1' }),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => ({}) }));
vi.mock('@/features/notify/get-notifier', () => ({ getNotifier: () => ({}) }));
vi.mock('@/features/chat/chat', () => ({ openDriverConversation: async () => ({ ok: false, message: 'x' }) }));
vi.mock('@/features/tripday/start', () => ({ startTrip: async () => ({ ok: true }) }));
vi.mock('@/features/tripday/location', () => ({ updateLocation: async () => ({ ok: true }) }));
vi.mock('@/features/tripday/boarding', () => ({ boardPassenger: async () => ({ ok: true, passenger: 'Ada O.', bookingId: 'b' }) }));
vi.mock('@/features/tripday/quick-messages', () => ({ sendQuickMessage: async () => ({ ok: true }) }));
vi.mock('@/features/tripday/stops', () => ({
  arriveAtStop: async () => ({ ok: true }),
  markNoShow: async () => ({ ok: true }),
  dropOff: async () => ({ ok: true, ended: false }),
}));
vi.mock('@/features/tripday/end', () => ({
  endTrip: async () => ({ ok: true, completed: 1, notBoarded: 0 }),
  answerUnconfirmed: async () => ({ ok: true }),
}));

import {
  arriveAtStopAction, boardPassengerAction, dropOffAction, endTripAction, markNoShowAction, startTripAction, updateLocationAction,
} from '@/features/tripday/actions';

describe('trip-day action guards', () => {
  it('board, check in, no-show, drop off, end and location accept a paused driver', async () => {
    await expect(boardPassengerAction('i', '1234')).resolves.toMatchObject({ ok: true });
    await expect(arriveAtStopAction('i', 0, { lat: 6.5, lng: 3.4 })).resolves.toEqual({ ok: true });
    await expect(markNoShowAction('b')).resolves.toEqual({ ok: true });
    await expect(dropOffAction('b')).resolves.toMatchObject({ ok: true });
    await expect(endTripAction('i')).resolves.toMatchObject({ ok: true });
    await expect(updateLocationAction('i', { lat: 6.5, lng: 3.4, accuracyM: 5 })).resolves.toEqual({ ok: true });
  });
  it('starting a trip still needs an active account', async () => {
    await expect(startTripAction('i')).rejects.toThrow('ACTIVE_ONLY');
  });
});
