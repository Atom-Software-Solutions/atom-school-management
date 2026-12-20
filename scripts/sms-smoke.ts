/**
 * Sends one SMS through whichever provider the .env selects, and prints the result.
 *   npx ts-node scripts/sms-smoke.ts 0701234567 "Test from Atom"
 *
 * With the Africa's Talking sandbox, nothing reaches a real phone: open the simulator
 * (https://developers.africastalking.com/simulator), enter the same number, and the message appears there.
 */
import 'dotenv/config';
import { AfricasTalkingSmsProvider } from '../src/sms/africastalking-sms.provider';
import { LogSmsProvider } from '../src/sms/log-sms.provider';
import { toE164 } from '../src/sms/phone.logic';
import { smsParts } from '../src/sms/sms-parts.logic';
import { smsSettings } from '../src/sms/sms.config';

async function main() {
  const [rawPhone, text = 'Test message from Atom School Management'] = process.argv.slice(2);
  const to = toE164(rawPhone);
  if (!to) {
    console.error('Usage: npx ts-node scripts/sms-smoke.ts <phone> [message]');
    process.exit(1);
  }
  const settings = smsSettings(process.env);
  console.log(`Provider: ${settings.note}`);
  console.log(`To: ${to}   Parts: ${smsParts(text).parts} (${smsParts(text).encoding})`);
  const provider = settings.provider === 'africastalking' ? new AfricasTalkingSmsProvider(settings.africastalking) : new LogSmsProvider();
  console.log(JSON.stringify(await provider.send({ to: [to], text }), null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
