'use client';

import { useEffect, useState } from 'react';
import { Button, Card } from '@/components/ui';

export const INSTALL_HINT_KEY = 'seatshare.installHintDismissedAt';
const THIRTY_DAYS = 30 * 86_400_000;

/** True on iOS Safari when SeatShare is not yet on the Home Screen (web push there needs it), unless dismissed in the last 30 days. */
export function shouldShowInstallHint(s: {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
  dismissedAt: number | null;
  now: number;
}): boolean {
  const ios = /iPhone|iPad|iPod/.test(s.userAgent) || (s.userAgent.includes('Macintosh') && s.maxTouchPoints > 1);
  const safari = s.userAgent.includes('Safari') && !/CriOS|FxiOS|EdgiOS/.test(s.userAgent);
  if (!ios || !safari || s.standalone) return false;
  return s.dismissedAt === null || s.now - s.dismissedAt > THIRTY_DAYS;
}

function readDismissedAt(): number | null {
  try {
    const raw = localStorage.getItem(INSTALL_HINT_KEY);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** Tells iPhone users to add SeatShare to the Home Screen so trip alerts can reach them. Renders nothing before mount. */
export function InstallHint() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const standalone =
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only values, read after mount to avoid a hydration mismatch
    setShow(
      shouldShowInstallHint({
        userAgent: navigator.userAgent,
        maxTouchPoints: navigator.maxTouchPoints,
        standalone,
        dismissedAt: readDismissedAt(),
        now: Date.now(),
      }),
    );
  }, []);

  if (!show) return null;
  return (
    <Card className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="font-semibold">Get trip alerts on your iPhone</p>
        <p className="mt-1 text-sm text-muted">Tap Share, then &lsquo;Add to Home Screen&rsquo;, then open SeatShare from your Home Screen.</p>
      </div>
      <Button
        variant="outline"
        className="shrink-0"
        onClick={() => {
          try {
            localStorage.setItem(INSTALL_HINT_KEY, String(Date.now()));
          } catch {
            // private mode: hide for this visit only
          }
          setShow(false);
        }}
      >
        Not now
      </Button>
    </Card>
  );
}
