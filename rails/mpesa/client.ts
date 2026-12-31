import { Buffer } from 'node:buffer';
import { normalizePhoneNumber } from './phone.js';

export type DarajaMode = 'sandbox' | 'mock' | 'production';

export interface DarajaConfig {
  mode: DarajaMode;
  consumerKey?: string;
  consumerSecret?: string;
  shortCode?: string;
  passkey?: string;
  callbackUrl?: string;
  initiatorName?: string;
  securityCredential?: string;
  baseUrl?: string;
}

export function darajaConfigFromEnvironment(
  env: Record<string, string | undefined> = process.env,
): DarajaConfig {
  const mode = env.MPESA_MODE ?? 'mock';
  if (mode !== 'mock' && mode !== 'sandbox' && mode !== 'production') {
    throw new Error('MPESA_MODE must be mock, sandbox, or production.');
  }

  return {
    mode,
    consumerKey: env.MPESA_CONSUMER_KEY,
    consumerSecret: env.MPESA_CONSUMER_SECRET,
    shortCode: env.MPESA_SHORT_CODE,
    passkey: env.MPESA_PASSKEY,
    callbackUrl: env.MPESA_CALLBACK_URL,
    initiatorName: env.MPESA_INITIATOR_NAME,
    securityCredential: env.MPESA_SECURITY_CREDENTIAL,
  };
}

export interface StkPushRequest {
  phoneNumber: string;
  amount: number;
  accountReference: string;
  transactionDesc: string;
}

export interface B2cRequest {
  phoneNumber: string;
  amount: number;
  remarks: string;
  occasion?: string;
}

export interface DarajaResponse {
  [key: string]: unknown;
}

type Fetcher = typeof fetch;

const BASE_URLS: Record<Exclude<DarajaMode, 'mock'>, string> = {
  sandbox: 'https://sandbox.safaricom.co.ke',
  production: 'https://api.safaricom.co.ke',
};

export class DarajaClient {
  private readonly fetcher: Fetcher;
  private readonly now: () => Date;
  private mockSequence = 0;

  constructor(
    private readonly config: DarajaConfig,
    options: { fetcher?: Fetcher; now?: () => Date } = {},
  ) {
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  async initiateStkPush(request: StkPushRequest): Promise<DarajaResponse> {
    const phoneNumber = normalizePhoneNumber(request.phoneNumber);
    this.validateAmount(request.amount);
    this.requireText(request.accountReference, 'Account reference', 12);
    this.requireText(request.transactionDesc, 'Transaction description', 13);
    if (this.config.mode === 'mock') {
      return this.request('/mpesa/stkpush/v1/processrequest', {}, 'stk');
    }

    const timestamp = this.timestamp();
    const payload = {
      BusinessShortCode: this.requireConfig('shortCode'),
      Password: Buffer.from(
        `${this.requireConfig('shortCode')}${this.requireConfig('passkey')}${timestamp}`,
      ).toString('base64'),
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: request.amount,
      PartyA: phoneNumber,
      PartyB: this.requireConfig('shortCode'),
      PhoneNumber: phoneNumber,
      CallBackURL: this.requireHttpsCallbackUrl(),
      AccountReference: request.accountReference,
      TransactionDesc: request.transactionDesc,
    };

    return this.request('/mpesa/stkpush/v1/processrequest', payload, 'stk');
  }

  async initiateB2c(request: B2cRequest): Promise<DarajaResponse> {
    const phoneNumber = normalizePhoneNumber(request.phoneNumber);
    this.validateAmount(request.amount);
    this.requireText(request.remarks, 'Remarks', 100);
    if (this.config.mode === 'mock') {
      return this.request('/mpesa/b2c/v1/paymentrequest', {}, 'b2c');
    }
    const payload = {
      InitiatorName: this.requireConfig('initiatorName'),
      SecurityCredential: this.requireConfig('securityCredential'),
      CommandID: 'BusinessPayment',
      Amount: request.amount,
      PartyA: this.requireConfig('shortCode'),
      PartyB: phoneNumber,
      Remarks: request.remarks,
      QueueTimeOutURL: this.requireHttpsCallbackUrl(),
      ResultURL: this.requireHttpsCallbackUrl(),
      Occasion: request.occasion ?? '',
    };

    return this.request('/mpesa/b2c/v1/paymentrequest', payload, 'b2c');
  }

  private async request(
    path: string,
    payload: Record<string, unknown>,
    operation: 'stk' | 'b2c',
  ): Promise<DarajaResponse> {
    if (this.config.mode === 'mock') {
      this.mockSequence += 1;
      return operation === 'stk'
        ? {
            MerchantRequestID: `MOCK-MERCHANT-${this.mockSequence}`,
            CheckoutRequestID: `MOCK-CHECKOUT-${this.mockSequence}`,
            ResponseCode: '0',
            ResponseDescription: 'Success. Request accepted for processing',
            CustomerMessage: 'Success. Request accepted for processing',
          }
        : {
            OriginatorConversationID: `MOCK-ORIGINATOR-${this.mockSequence}`,
            ConversationID: `MOCK-CONVERSATION-${this.mockSequence}`,
            ResponseCode: '0',
            ResponseDescription: 'Accept the service request successfully.',
          };
    }

    const accessToken = await this.accessToken();
    const response = await this.fetcher(`${this.baseUrl()}${path}`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    return this.readResponse(response);
  }

  private async accessToken(): Promise<string> {
    const credentials = Buffer.from(
      `${this.requireConfig('consumerKey')}:${this.requireConfig('consumerSecret')}`,
    ).toString('base64');
    const response = await this.fetcher(
      `${this.baseUrl()}/oauth/v1/generate?grant_type=client_credentials`,
      { headers: { Authorization: `Basic ${credentials}` } },
    );
    const body = await this.readResponse(response);

    if (typeof body.access_token !== 'string' || body.access_token.length === 0) {
      throw new Error('Daraja did not return an access token.');
    }

    return body.access_token;
  }

  private async readResponse(response: Response): Promise<DarajaResponse> {
    let body: unknown;

    try {
      body = await response.json();
    } catch {
      throw new Error(`Daraja returned an invalid response (HTTP ${response.status}).`);
    }

    if (!response.ok || body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error(`Daraja request failed (HTTP ${response.status}).`);
    }

    return body as DarajaResponse;
  }

  private baseUrl(): string {
    if (this.config.mode !== 'sandbox' && this.config.mode !== 'production') {
      throw new Error('A live Daraja mode is required for network requests.');
    }
    const baseUrl = this.config.baseUrl ?? BASE_URLS[this.config.mode];
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new Error('Daraja API endpoints must be valid HTTPS URLs.');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error('Daraja API endpoints must use HTTPS.');
    }
    return parsed.toString().replace(/\/+$/, '');
  }

  private requireHttpsCallbackUrl(): string {
    const callbackUrl = this.requireConfig('callbackUrl');
    let parsed: URL;
    try {
      parsed = new URL(callbackUrl);
    } catch {
      throw new Error('Daraja callback URLs must be valid HTTPS URLs.');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error('Daraja callback URLs must use HTTPS.');
    }
    return callbackUrl;
  }

  private timestamp(): string {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(this.now());
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return `${value('year')}${value('month')}${value('day')}${value('hour')}${value('minute')}${value('second')}`;
  }

  private requireConfig(key: keyof DarajaConfig): string {
    const value = this.config[key];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`Daraja configuration "${key}" is required.`);
    }
    return value;
  }

  private validateAmount(amount: number): void {
    if (!Number.isSafeInteger(amount) || amount < 1) {
      throw new Error('Amount must be a positive whole number of Kenyan shillings.');
    }
  }

  private requireText(value: string, name: string, maxLength: number): void {
    if (typeof value !== 'string' || value.trim() === '' || value.length > maxLength) {
      throw new Error(`${name} must contain between 1 and ${maxLength} characters.`);
    }
  }
}
