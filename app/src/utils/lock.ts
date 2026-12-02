/** True when the app was away long enough that the PIN must be asked again. */
export function shouldLock(backgroundedAt: number | null, now: number, timeoutMs: number): boolean {
  return backgroundedAt !== null && now - backgroundedAt >= timeoutMs;
}
