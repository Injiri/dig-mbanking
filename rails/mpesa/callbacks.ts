import { normalizePhoneNumber } from './phone.js';
import type { CallbackIdempotencyStore } from './idempotency.js';

export interface MpesaCallback {
  type: 'stk' | 'c2b';
  transactionId: string;
  status: 'success' | 'failed';
  amount?: number;
  phoneNumber?: string;
  receiptNumber?: string;
  resultDescription?: string;
}

export class InvalidCallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCallbackError';
  }
}

export function parseDarajaCallback(payload: unknown): MpesaCallback {
  if (!isRecord(payload)) {
    throw new InvalidCallbackError('Callback body must be an object.');
  }

  const body = isRecord(payload.Body) ? payload.Body : payload;
  if (isRecord(body.stkCallback)) {
    return parseStkCallback(body.stkCallback);
  }
  return parseC2bCallback(body);
}

export async function handleDarajaCallback<Result>(
  payload: unknown,
  store: CallbackIdempotencyStore<Result>,
  handler: (callback: MpesaCallback) => Promise<Result> | Result,
): Promise<{ processed: boolean; result: Result }> {
  const callback = parseDarajaCallback(payload);
  const fingerprint = JSON.stringify(callback);
  const idempotencyKey = `${callback.type}:${callback.transactionId}`;
  return store.processOnce(idempotencyKey, fingerprint, () => handler(callback));
}

function parseStkCallback(callback: Record<string, unknown>): MpesaCallback {
  const transactionId = requiredString(callback.CheckoutRequestID, 'CheckoutRequestID');
  const resultCode = callback.ResultCode;
  if (!Number.isInteger(resultCode) || (resultCode as number) < 0) {
    throw new InvalidCallbackError('ResultCode must be a non-negative integer.');
  }
  const status = resultCode === 0 ? 'success' : 'failed';
  const metadata = metadataItems(callback.CallbackMetadata);
  const amount = metadata.get('Amount');
  const phone = metadata.get('PhoneNumber');
  const receipt = metadata.get('MpesaReceiptNumber');

  if (status === 'success' && (typeof amount !== 'number' || typeof phone !== 'number' || typeof receipt !== 'string')) {
    throw new InvalidCallbackError('Successful STK callback is missing transaction metadata.');
  }

  return {
    type: 'stk',
    transactionId,
    status,
    ...(typeof amount === 'number' ? { amount: positiveAmount(amount) } : {}),
    ...(typeof phone === 'number' ? { phoneNumber: normalizePhoneNumber(String(phone)) } : {}),
    ...(typeof receipt === 'string' ? { receiptNumber: requiredString(receipt, 'MpesaReceiptNumber') } : {}),
    ...(typeof callback.ResultDesc === 'string' ? { resultDescription: callback.ResultDesc } : {}),
  };
}

function parseC2bCallback(body: Record<string, unknown>): MpesaCallback {
  return {
    type: 'c2b',
    transactionId: requiredString(body.TransID, 'TransID'),
    status: 'success',
    amount: positiveAmount(parseAmount(body.TransAmount)),
    phoneNumber: normalizePhoneNumber(requiredString(body.MSISDN, 'MSISDN')),
    receiptNumber: requiredString(body.TransID, 'TransID'),
  };
}

function metadataItems(value: unknown): Map<string, unknown> {
  if (!isRecord(value) || !Array.isArray(value.Item)) {
    return new Map();
  }

  const items = new Map<string, unknown>();
  for (const item of value.Item) {
    if (isRecord(item) && typeof item.Name === 'string' && 'Value' in item) {
      items.set(item.Name, item.Value);
    }
  }
  return items;
}

function parseAmount(value: unknown): number {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new InvalidCallbackError('TransAmount must be numeric.');
  }
  const amount = Number(value);
  return positiveAmount(amount);
}

function positiveAmount(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new InvalidCallbackError('Transaction amount must be positive.');
  }
  return amount;
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidCallbackError(`${name} is required.`);
  }
  return value.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
