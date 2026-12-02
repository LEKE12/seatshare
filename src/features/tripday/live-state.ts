// Client-safe pure state for the passenger's live view.
export type LiveLoc = { lat: number; lng: number; recordedAt: string };
export type LiveState = {
  instanceStatus: string;
  loc: LiveLoc | null;
};

/** Whether the live view should listen for the driver's position: the booking is live and the trip is not over. */
export function shouldSubscribe(
  bookingLive: boolean,
  instanceStatus: string,
): boolean {
  return (
    bookingLive &&
    (instanceStatus === "scheduled" || instanceStatus === "in_progress")
  );
}

/** A location event is only delivered once the instance is in progress, so the first one also means "started". */
export function applyLocation(state: LiveState, loc: LiveLoc): LiveState {
  if (state.loc && state.loc.recordedAt > loc.recordedAt) return state;
  return {
    instanceStatus:
      state.instanceStatus === "scheduled"
        ? "in_progress"
        : state.instanceStatus,
    loc,
  };
}
