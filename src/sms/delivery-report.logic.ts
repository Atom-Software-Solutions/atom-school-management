/**
 * Delivery reports: the network telling us, after the provider accepted a message, whether it
 * reached the phone. Pure functions; the webhook and service do the I/O.
 */
import type { DeliveryStatus } from './sms-send.logic';

export interface DeliveryReport {
  providerMessageId: string;
  /** null: an in-between state (sent to the network, buffered): nothing to record yet */
  status: 'DELIVERED' | 'FAILED' | null;
  failureCode?: string;
  failureReason?: string;
}

/** Africa's Talking `failureReason` -> words for a school admin. */
const AT_FAILURE: Record<string, string> = {
  InsufficientCredit: 'Atom’s SMS account was out of balance',
  InvalidLinkId: 'The SMS provider rejected the message',
  UserIsInactive: 'The phone is switched off or the line is inactive',
  UserInBlackList: 'This number has blocked messages from this sender',
  UserAccountSuspended: 'This line is suspended',
  NotNetworkSubscriber: 'This number is not on a mobile network',
  UserNotSubscribedToProduct: 'This number can’t receive these messages',
  UserDoesNotExist: 'This number does not exist',
  DeliveryFailure: 'The network could not deliver it',
  DoNotDisturbRejection: 'This number has Do Not Disturb turned on',
};

/** Africa's Talking statuses that end in failure, when no failureReason says more. */
const AT_FAILED_STATUS: Record<string, string> = {
  Failed: 'The network could not deliver it',
  Rejected: 'The network rejected it',
  AbsentSubscriber: 'The phone was off or out of coverage',
  Expired: 'The phone stayed unreachable until the message expired',
};

/**
 * Africa's Talking posts (form-encoded): id, status, phoneNumber, networkCode, failureReason, retryCount.
 * status: Success = delivered; Sent / Submitted / Buffered = still on its way; the rest failed.
 * Returns null when the body isn't a delivery report.
 */
export function parseAtDeliveryReport(body: unknown): DeliveryReport | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const id = typeof b.id === 'string' ? b.id.trim() : '';
  const status = typeof b.status === 'string' ? b.status.trim() : '';
  if (!id || !status) return null;

  if (status === 'Success') return { providerMessageId: id, status: 'DELIVERED' };
  if (status === 'Sent' || status === 'Submitted' || status === 'Buffered') return { providerMessageId: id, status: null };

  const reason = typeof b.failureReason === 'string' ? b.failureReason.trim() : '';
  return {
    providerMessageId: id,
    status: 'FAILED',
    failureCode: reason || status,
    failureReason: AT_FAILURE[reason] ?? AT_FAILED_STATUS[status] ?? 'The network could not deliver it',
  };
}

/**
 * Which stored statuses a report may move a message out of. Statuses only move forward, so a late
 * or repeated report can't undo a later one: DELIVERED is final; FAILED may still become DELIVERED
 * (networks retry); REJECTED messages never went out.
 */
export function canMoveFrom(next: 'DELIVERED' | 'FAILED'): DeliveryStatus[] {
  return next === 'DELIVERED' ? ['QUEUED', 'ACCEPTED', 'UNKNOWN', 'FAILED'] : ['QUEUED', 'ACCEPTED', 'UNKNOWN'];
}
