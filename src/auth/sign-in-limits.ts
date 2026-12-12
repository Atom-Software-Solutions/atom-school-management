/**
 * Sign-in lockout (pure: no database). Counts come from LoginAttempt, so the limits hold across
 * every serverless instance, unlike an in-memory counter.
 *
 * Unknown emails are recorded too, so a locked email says nothing about whether an account exists.
 * The lock applies even with the right password: otherwise an attacker could keep guessing and
 * learn which guess was right.
 */
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** Failed sign-ins for one email within the window before it's locked */
export const MAX_FAILURES_PER_EMAIL = 5;
/** Failed sign-ins from one IP (any emails) within the window before it's locked */
export const MAX_FAILURES_PER_IP = 30;
/** One reset email per account this often; extra requests get the same reply but send nothing */
export const RESET_EMAIL_COOLDOWN_MS = 2 * 60 * 1000;

/** Minutes until the oldest failure in the window drops out (at least 1), for the message. */
export function minutesUntilUnlocked(oldestFailureInWindow: Date, now: Date): number {
  const unlockAt = oldestFailureInWindow.getTime() + SIGN_IN_WINDOW_MS;
  return Math.max(1, Math.ceil((unlockAt - now.getTime()) / 60_000));
}

export const lockedMessage = (minutes: number) =>
  `Too many failed sign-in attempts. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.`;

/** True while a reset email sent at (expiry − 1 hour) is still within the cooldown. */
export function resetEmailOnCooldown(resetExpires: Date | null | undefined, resetValidityMs: number, now: Date): boolean {
  if (!resetExpires) return false;
  const sentAt = resetExpires.getTime() - resetValidityMs;
  return now.getTime() - sentAt < RESET_EMAIL_COOLDOWN_MS;
}
