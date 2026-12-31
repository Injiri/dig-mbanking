import { describe, expect, it, vi } from 'vitest';
import {
  DarajaClient,
  darajaConfigFromEnvironment,
  DuplicateCallbackConflictError,
  handleDarajaCallback,
  InMemoryCallbackIdempotencyStore,
  normalizePhoneNumber,
  parseDarajaCallback,
} from './index.js';

describe('Kenyan phone normalization', () => {
  it.each([
    ['0712345678', '254712345678'],
    ['+254712345678', '254712345678'],
    ['254712345678', '254712345678'],
    ['(0712) 345-678', '254712345678'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizePhoneNumber(input)).toBe(expected);
  });

  it('rejects non-Kenyan and malformed numbers', () => {
    expect(() => normalizePhoneNumber('+12025550123')).toThrow();
    expect(() => normalizePhoneNumber('071234567')).toThrow();
  });
});

describe('Daraja client', () => {
  it('returns mock responses without contacting the network', async () => {
    const fetcher = vi.fn();
    const client = new DarajaClient({ mode: 'mock' }, { fetcher });

    await expect(client.initiateStkPush({
      phoneNumber: '0712345678',
      amount: 100,
      accountReference: 'ACCT-1',
      transactionDesc: 'Deposit',
    })).resolves.toMatchObject({ ResponseCode: '0', CheckoutRequestID: 'MOCK-CHECKOUT-1' });
    await expect(client.initiateB2c({
      phoneNumber: '+254712345678',
      amount: 50,
      remarks: 'Withdrawal',
    })).resolves.toMatchObject({ ResponseCode: '0', ConversationID: 'MOCK-CONVERSATION-2' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('sends normalized STK details to Daraja using an access token', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'test-token' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ResponseCode: '0' })));
    const client = new DarajaClient({
      mode: 'sandbox',
      consumerKey: 'key',
      consumerSecret: 'secret',
      shortCode: '123456',
      passkey: 'pass',
      callbackUrl: 'https://example.test/callback',
    }, { fetcher, now: () => new Date('2025-01-01T00:00:00Z') });

    await client.initiateStkPush({
      phoneNumber: '0712345678',
      amount: 100,
      accountReference: 'ACCT-1',
      transactionDesc: 'Deposit',
    });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0]).toContain('/mpesa/stkpush/v1/processrequest');
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({
      Amount: 100,
      PartyA: '254712345678',
      PhoneNumber: '254712345678',
    });
  });

  it('sends B2C withdrawals to Daraja with the configured initiator', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'test-token' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ResponseCode: '0' })));
    const client = new DarajaClient({
      mode: 'sandbox',
      consumerKey: 'key',
      consumerSecret: 'secret',
      shortCode: '123456',
      callbackUrl: 'https://example.test/callback',
      initiatorName: 'test-initiator',
      securityCredential: 'encrypted-credential',
    }, { fetcher });

    await client.initiateB2c({
      phoneNumber: '0712345678',
      amount: 50,
      remarks: 'Withdrawal',
    });

    expect(fetcher.mock.calls[1][0]).toContain('/mpesa/b2c/v1/paymentrequest');
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({
      InitiatorName: 'test-initiator',
      Amount: 50,
      PartyA: '123456',
      PartyB: '254712345678',
      SecurityCredential: 'encrypted-credential',
    });
  });

  it('rejects invalid amounts before making a request', async () => {
    const client = new DarajaClient({ mode: 'mock' });
    await expect(client.initiateStkPush({
      phoneNumber: '0712345678',
      amount: 0,
      accountReference: 'ACCT-1',
      transactionDesc: 'Deposit',
    })).rejects.toThrow('Amount must be a positive whole number');
  });

  it('rejects insecure callback URLs before making a request', async () => {
    const fetcher = vi.fn();
    const client = new DarajaClient({
      mode: 'sandbox',
      shortCode: '123456',
      passkey: 'pass',
      callbackUrl: 'http://example.test/callback',
    }, { fetcher });

    await expect(client.initiateStkPush({
      phoneNumber: '0712345678',
      amount: 100,
      accountReference: 'ACCT-1',
      transactionDesc: 'Deposit',
    })).rejects.toThrow('Daraja callback URLs must use HTTPS.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses mock mode by default and rejects invalid environment settings', () => {
    expect(darajaConfigFromEnvironment({}).mode).toBe('mock');
    expect(() => darajaConfigFromEnvironment({ MPESA_MODE: 'live' })).toThrow(
      'MPESA_MODE must be mock, sandbox, or production.',
    );
  });
});

const stkSuccess = {
  Body: {
    stkCallback: {
      MerchantRequestID: 'merchant-1',
      CheckoutRequestID: 'checkout-1',
      ResultCode: 0,
      ResultDesc: 'The service request is processed successfully.',
      CallbackMetadata: {
        Item: [
          { Name: 'Amount', Value: 100 },
          { Name: 'MpesaReceiptNumber', Value: 'QWE123' },
          { Name: 'PhoneNumber', Value: 254712345678 },
        ],
      },
    },
  },
};

describe('Daraja callbacks', () => {
  it('parses successful STK callbacks', () => {
    expect(parseDarajaCallback(stkSuccess)).toMatchObject({
      type: 'stk',
      transactionId: 'checkout-1',
      status: 'success',
      amount: 100,
      receiptNumber: 'QWE123',
      phoneNumber: '254712345678',
    });
  });

  it('parses C2B callbacks and rejects malformed success payloads', () => {
    expect(parseDarajaCallback({
      TransID: 'receipt-1',
      TransAmount: '12.5',
      MSISDN: '0712345678',
    })).toMatchObject({
      type: 'c2b',
      transactionId: 'receipt-1',
      amount: 12.5,
      phoneNumber: '254712345678',
    });
    expect(() => parseDarajaCallback({ TransID: 'receipt-1' })).toThrow();
    expect(() => parseDarajaCallback({
      ...stkSuccess,
      Body: { stkCallback: { CheckoutRequestID: 'x', ResultCode: 0 } },
    })).toThrow('missing transaction metadata');
  });

  it('processes a callback once, coalesces concurrent deliveries, and rejects ID reuse', async () => {
    const store = new InMemoryCallbackIdempotencyStore<string>();
    const handler = vi.fn().mockResolvedValue('credited');
    const results = await Promise.all([
      handleDarajaCallback(stkSuccess, store, handler),
      handleDarajaCallback(stkSuccess, store, handler),
    ]);

    expect(results.map((result) => result.processed)).toEqual([true, false]);
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(handleDarajaCallback({
      Body: {
        stkCallback: {
          ...stkSuccess.Body.stkCallback,
          ResultDesc: 'Different callback',
        },
      },
    }, store, handler)).rejects.toBeInstanceOf(DuplicateCallbackConflictError);
  });
});
