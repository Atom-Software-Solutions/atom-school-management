import { AfricasTalkingConfig } from './africastalking-sms.provider';

export type SmsProviderName = 'log' | 'africastalking';

export interface SmsSettings {
  provider: SmsProviderName;
  /** Why the provider was chosen, for the startup log (never holds secrets). */
  note: string;
  africastalking: AfricasTalkingConfig;
}

type Env = Record<string, string | undefined>;

/**
 * Picks the SMS provider from the environment. Safety rules:
 * - SMS_PROVIDER unset or unknown -> "log" (nothing is sent).
 * - Outside production, Africa's Talking is used only with the sandbox account unless
 *   SMS_ALLOW_LIVE=true, so a copied .env can't text real parents from a laptop.
 */
export function smsSettings(env: Env): SmsSettings {
  const africastalking: AfricasTalkingConfig = {
    username: env.AT_USERNAME?.trim() ?? '',
    apiKey: env.AT_API_KEY?.trim() ?? '',
    baseUrl: env.AT_BASE_URL?.trim() || (env.AT_USERNAME?.trim() === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com'),
    senderId: env.AT_SENDER_ID?.trim() || undefined,
  };
  const wanted = env.SMS_PROVIDER?.trim().toLowerCase();
  const production = env.NODE_ENV === 'production';

  if (wanted !== 'africastalking') {
    return {
      provider: 'log',
      note: wanted && wanted !== 'log' ? `unknown SMS_PROVIDER "${wanted}", logging only` : 'logging only, nothing is sent',
      africastalking,
    };
  }
  const sandbox = africastalking.username === 'sandbox' || africastalking.baseUrl.includes('sandbox');
  if (!production && !sandbox && env.SMS_ALLOW_LIVE !== 'true') {
    return { provider: 'log', note: 'live Africa’s Talking account outside production: logging only (set SMS_ALLOW_LIVE=true to really send)', africastalking };
  }
  return { provider: 'africastalking', note: sandbox ? "Africa's Talking sandbox" : "Africa's Talking LIVE", africastalking };
}
