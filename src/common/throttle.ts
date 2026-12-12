import { Throttle } from '@nestjs/throttler';

const perMinute = (limit: number) => Throttle({ default: { ttl: 60_000, limit } });

/** Per-IP limits for routes worth abusing (passwords, emails sent, paid AI calls). */
export const Limits = {
  /** Sign-in (the database lockout in AuthService is the real brute-force limit) */
  signIn: () => perMinute(10),
  /** Registering, password resets: each can send an email */
  accountEmail: () => perMinute(5),
  /** Resending a verification email */
  verificationEmail: () => perMinute(3),
  /** Token refresh */
  refresh: () => perMinute(30),
  /** Sending email or messages on the school's behalf */
  sendMessages: () => perMinute(20),
  /** Ask Atom (each message is a paid AI call) */
  assistant: () => perMinute(20),
};
