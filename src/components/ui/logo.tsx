import { IconCar } from "./icons";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span role="img" aria-label="SeatShare" className="inline-flex items-center gap-[7px] text-xl font-extrabold tracking-tight">
      <span className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-lg bg-accent text-ink">
        <IconCar className="h-4 w-4" />
      </span>
      {!compact && (
        <span>
          Seat<span className="text-brand">Share</span>
        </span>
      )}
    </span>
  );
}
