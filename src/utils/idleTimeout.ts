import { useEffect, useRef } from 'react';

/** Input events that count as a person using the console (polling and live updates do not). */
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
const CHECK_INTERVAL_MS = 15_000;

/** True when the console has had no user input for `idleMinutes` (0 disables the timeout). */
export function isIdleExpired(lastActivityMs: number, nowMs: number, idleMinutes: number): boolean {
  return idleMinutes > 0 && nowMs - lastActivityMs >= idleMinutes * 60_000;
}

/**
 * Signs the console out after a period without keyboard, pointer or touch input (session lock,
 * IEC 62443-4-2 CR 2.5). The server keeps its own absolute session lifetime; this covers a
 * console left open on a shared workstation.
 */
export function useIdleTimeout(idleMinutes: number, active: boolean, onIdle: () => void): void {
  const lastActivity = useRef(Date.now());
  const onIdleRef = useRef(onIdle);
  onIdleRef.current = onIdle;

  useEffect(() => {
    if (!active || idleMinutes <= 0) return undefined;
    lastActivity.current = Date.now();
    const touch = () => {
      lastActivity.current = Date.now();
    };
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, touch, { passive: true });
    const timer = window.setInterval(() => {
      if (isIdleExpired(lastActivity.current, Date.now(), idleMinutes)) {
        window.clearInterval(timer);
        onIdleRef.current();
      }
    }, CHECK_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, touch);
    };
  }, [active, idleMinutes]);
}
