import { AfricasTalkingSmsProvider, parseAtCost, parseAtResponse } from './africastalking-sms.provider';
import { LogSmsProvider, mask } from './log-sms.provider';
import { smsSettings } from './sms.config';

const A = '+256701234567';
const B = '+256772000001';
const C = '+256752000002';

const atBody = (recipients: object[]) => ({ SMSMessageData: { Message: 'Sent', Recipients: recipients } });
const jsonResponse = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

const config = { username: 'sandbox', apiKey: 'key-123', baseUrl: 'https://api.sandbox.africastalking.com/', senderId: 'ATOMSCHOOL' };

describe('parseAtResponse', () => {
  it('maps accepted, rejected and missing numbers', () => {
    const out = parseAtResponse(
      [A, B, C],
      atBody([
        { statusCode: 101, number: A, status: 'Success', cost: 'UGX 25.0000', messageId: 'ATXid_1' },
        { statusCode: 403, number: B, status: 'InvalidPhoneNumber', cost: '0', messageId: 'None' },
      ]),
    );
    expect(out).toEqual([
      { to: A, status: 'accepted', providerMessageId: 'ATXid_1', cost: { amount: 25, currency: 'UGX' } },
      { to: B, status: 'rejected', code: 'INVALID_PHONE', reason: 'Not a valid phone number' },
      { to: C, status: 'unknown', code: 'NO_PROVIDER_ANSWER', reason: expect.any(String) },
    ]);
  });

  it('queued counts as accepted; unknown codes are rejected', () => {
    const [q, x] = parseAtResponse(
      [A, B],
      atBody([
        { statusCode: 102, number: A, messageId: 'q1' },
        { statusCode: 999, number: B },
      ]),
    );
    expect(q.status).toBe('accepted');
    expect(x).toMatchObject({ status: 'rejected', code: 'PROVIDER_REJECTED' });
  });

  it('copes with junk bodies', () => {
    expect(parseAtResponse([A], null)[0].status).toBe('unknown');
    expect(parseAtResponse([A], { nope: 1 })[0].status).toBe('unknown');
  });

  it('parseAtCost', () => {
    expect(parseAtCost('UGX 25.0000')).toEqual({ amount: 25, currency: 'UGX' });
    expect(parseAtCost('KES 0.8000')).toEqual({ amount: 0.8, currency: 'KES' });
    expect(parseAtCost('0')).toBeUndefined();
    expect(parseAtCost(undefined)).toBeUndefined();
  });
});

describe('AfricasTalkingSmsProvider', () => {
  it('posts a form with the key in the header, sender ID and deduped numbers', async () => {
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(201, atBody([{ statusCode: 101, number: A, messageId: 'm1' }])));
    const p = new AfricasTalkingSmsProvider(config, fetchFn);
    const out = await p.send({ to: [A, A], text: 'Hello & welcome' });

    expect(out).toHaveLength(1);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.sandbox.africastalking.com/version1/messaging');
    expect(init.headers.apiKey).toBe('key-123');
    const form = new URLSearchParams(init.body);
    expect(Object.fromEntries(form)).toEqual({ username: 'sandbox', to: A, message: 'Hello & welcome', bulkSMSMode: '1', from: 'ATOMSCHOOL' });
    expect(init.body).not.toContain('key-123');
  });

  it('leaves out "from" when there is no sender ID', async () => {
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(201, atBody([])));
    await new AfricasTalkingSmsProvider({ ...config, senderId: undefined }, fetchFn).send({ to: [A], text: 'x' });
    expect(new URLSearchParams(fetchFn.mock.calls[0][1].body).has('from')).toBe(false);
  });

  it('sends in chunks', async () => {
    const fetchFn = jest.fn().mockImplementation(async (_u: string, init: { body: string }) => {
      const nums = new URLSearchParams(init.body).get('to')!.split(',');
      return jsonResponse(201, atBody(nums.map((n, i) => ({ statusCode: 101, number: n, messageId: `${n}-${i}` }))));
    });
    const out = await new AfricasTalkingSmsProvider({ ...config, chunkSize: 2 }, fetchFn).send({ to: [A, B, C], text: 'x' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(out.map((r) => r.status)).toEqual(['accepted', 'accepted', 'accepted']);
  });

  it('a timeout or network error is "unknown", never "rejected" (it may have gone out)', async () => {
    const fetchFn = jest.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
    const out = await new AfricasTalkingSmsProvider(config, fetchFn).send({ to: [A, B], text: 'x' });
    expect(out.every((r) => r.status === 'unknown')).toBe(true);
  });

  it('HTTP 5xx is unknown; 401 and other 4xx are rejected', async () => {
    const send = (status: number) =>
      new AfricasTalkingSmsProvider(config, jest.fn().mockResolvedValue(jsonResponse(status, 'err'))).send({ to: [A], text: 'x' });
    expect((await send(500))[0].status).toBe('unknown');
    expect((await send(401))[0]).toMatchObject({ status: 'rejected', code: 'PROVIDER_AUTH' });
    expect((await send(400))[0].status).toBe('rejected');
  });

  it('without credentials it sends nothing and rejects', async () => {
    const fetchFn = jest.fn();
    const out = await new AfricasTalkingSmsProvider({ ...config, apiKey: '' }, fetchFn).send({ to: [A], text: 'x' });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(out[0]).toMatchObject({ status: 'rejected', code: 'PROVIDER_AUTH' });
  });

  it('no numbers, no request', async () => {
    const fetchFn = jest.fn();
    expect(await new AfricasTalkingSmsProvider(config, fetchFn).send({ to: [], text: 'x' })).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('LogSmsProvider', () => {
  it('accepts each distinct number and masks them', async () => {
    const out = await new LogSmsProvider().send({ to: [A, A, B], text: 'hi' });
    expect(out.map((r) => r.status)).toEqual(['accepted', 'accepted']);
    expect(new Set(out.map((r) => r.providerMessageId)).size).toBe(2);
    expect(mask(A)).toBe('+256701***67');
  });
});

describe('smsSettings', () => {
  it('logs only unless SMS_PROVIDER=africastalking', () => {
    expect(smsSettings({}).provider).toBe('log');
    expect(smsSettings({ SMS_PROVIDER: 'twilio', NODE_ENV: 'production' }).provider).toBe('log');
  });

  it('sandbox works anywhere and defaults to the sandbox URL', () => {
    const s = smsSettings({ SMS_PROVIDER: 'africastalking', AT_USERNAME: 'sandbox', AT_API_KEY: 'k' });
    expect(s.provider).toBe('africastalking');
    expect(s.africastalking.baseUrl).toBe('https://api.sandbox.africastalking.com');
  });

  it('a live account outside production only logs, unless SMS_ALLOW_LIVE=true', () => {
    const live = { SMS_PROVIDER: 'africastalking', AT_USERNAME: 'atom', AT_API_KEY: 'k', NODE_ENV: 'development' };
    expect(smsSettings(live).provider).toBe('log');
    expect(smsSettings({ ...live, SMS_ALLOW_LIVE: 'true' }).provider).toBe('africastalking');
    const prod = smsSettings({ ...live, NODE_ENV: 'production' });
    expect(prod.provider).toBe('africastalking');
    expect(prod.africastalking.baseUrl).toBe('https://api.africastalking.com');
  });

  it('notes never contain the key', () => {
    const s = smsSettings({ SMS_PROVIDER: 'africastalking', AT_USERNAME: 'sandbox', AT_API_KEY: 'secret-key' });
    expect(s.note).not.toContain('secret-key');
  });
});
