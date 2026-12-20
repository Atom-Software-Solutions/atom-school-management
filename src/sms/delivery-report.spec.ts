import { canMoveFrom, parseAtDeliveryReport } from './delivery-report.logic';
import { SmsWebhookController, webhookSecretOk } from './sms-webhook.controller';

describe('parseAtDeliveryReport', () => {
  it('Success = delivered; Sent/Submitted/Buffered = nothing yet', () => {
    expect(parseAtDeliveryReport({ id: 'ATXid_1', status: 'Success', phoneNumber: '+256701234567' })).toEqual({
      providerMessageId: 'ATXid_1',
      status: 'DELIVERED',
    });
    for (const status of ['Sent', 'Submitted', 'Buffered']) expect(parseAtDeliveryReport({ id: 'x', status })?.status).toBeNull();
  });

  it('failures carry a code and a readable reason', () => {
    expect(parseAtDeliveryReport({ id: 'x', status: 'Failed', failureReason: 'UserIsInactive' })).toEqual({
      providerMessageId: 'x',
      status: 'FAILED',
      failureCode: 'UserIsInactive',
      failureReason: 'The phone is switched off or the line is inactive',
    });
    expect(parseAtDeliveryReport({ id: 'x', status: 'AbsentSubscriber' })).toMatchObject({
      failureCode: 'AbsentSubscriber',
      failureReason: 'The phone was off or out of coverage',
    });
    expect(parseAtDeliveryReport({ id: 'x', status: 'Weird' })).toMatchObject({ status: 'FAILED', failureReason: 'The network could not deliver it' });
  });

  it('not a report', () => {
    expect(parseAtDeliveryReport(undefined)).toBeNull();
    expect(parseAtDeliveryReport({ status: 'Success' })).toBeNull();
    expect(parseAtDeliveryReport({ id: 'x' })).toBeNull();
  });
});

describe('canMoveFrom (forward only)', () => {
  it('DELIVERED is final; FAILED can still become DELIVERED; REJECTED never changes', () => {
    expect(canMoveFrom('DELIVERED')).toEqual(['QUEUED', 'ACCEPTED', 'UNKNOWN', 'FAILED']);
    expect(canMoveFrom('FAILED')).toEqual(['QUEUED', 'ACCEPTED', 'UNKNOWN']);
    expect(canMoveFrom('FAILED')).not.toContain('DELIVERED');
  });
});

describe('webhook', () => {
  const secret = 'a'.repeat(32);
  it('webhookSecretOk: exact match of a long enough secret only', () => {
    expect(webhookSecretOk(secret, secret)).toBe(true);
    expect(webhookSecretOk('a'.repeat(31), secret)).toBe(false);
    expect(webhookSecretOk(undefined, secret)).toBe(false);
    expect(webhookSecretOk('short', 'short')).toBe(false);
    expect(webhookSecretOk(secret, undefined)).toBe(false);
  });

  it('404 on a wrong secret or provider; reports go to the service', async () => {
    process.env.SMS_WEBHOOK_SECRET = secret;
    const sms = { applyDeliveryReport: jest.fn().mockResolvedValue({ updated: true }) };
    const c = new SmsWebhookController(sms as any);
    await expect(c.deliveryReport('africastalking', 'wrong', {})).rejects.toThrow('Not Found');
    await expect(c.deliveryReport('twilio', secret, {})).rejects.toThrow('Not Found');
    expect(await c.deliveryReport('africastalking', secret, { junk: 1 })).toEqual({ ok: true });
    expect(await c.deliveryReport('africastalking', secret, { id: 'm1', status: 'Success' })).toEqual({ ok: true, updated: true });
    expect(sms.applyDeliveryReport).toHaveBeenCalledWith('africastalking', { providerMessageId: 'm1', status: 'DELIVERED' });
    delete process.env.SMS_WEBHOOK_SECRET;
  });
});
