import { normalizePhoneNumber } from '../mpesa/phone.js';

export type UssdResponse = { response: string; action: 'CON' | 'END' };

export interface UssdRequest {
  sessionId: string;
  phoneNumber: string;
  text: string;
}

export interface UssdBankingService {
  verifyPin(phoneNumber: string, pin: string): Promise<boolean>;
  getBalance(phoneNumber: string): Promise<number>;
  getMiniStatement(phoneNumber: string, limit: number): Promise<string[]>;
  requestDeposit(phoneNumber: string, amount: number): Promise<string>;
  sendMoney(phoneNumber: string, recipient: string, amount: number): Promise<string>;
}

const menu = 'Welcome to Dig Banking\n1. Check Balance\n2. Mini Statement\n3. Deposit\n4. Send Money';
const invalidPin = 'Invalid PIN.';
const invalidInput = 'Invalid input.';

export async function handleUssdRequest(
  request: UssdRequest,
  banking: UssdBankingService,
): Promise<UssdResponse> {
  let phoneNumber: string;
  try {
    phoneNumber = normalizePhoneNumber(request.phoneNumber);
  } catch {
    return end('Invalid phone number.');
  }

  const input = request.text.trim();
  if (!input) {
    return continueSession(menu);
  }

  const parts = input.split('*').map((part) => part.trim());
  if (parts[0] === '0') {
    return continueSession(menu);
  }

  try {
    switch (parts[0]) {
      case '1':
        return await balance(parts, phoneNumber, banking);
      case '2':
        return await statement(parts, phoneNumber, banking);
      case '3':
        return await deposit(parts, phoneNumber, banking);
      case '4':
        return await transfer(parts, phoneNumber, banking);
      default:
        return end(invalidInput);
    }
  } catch {
    return end('Unable to complete your request. Please try again later.');
  }
}

async function balance(
  parts: string[],
  phoneNumber: string,
  banking: UssdBankingService,
): Promise<UssdResponse> {
  const pin = await verifiedPin(parts, phoneNumber, banking);
  if (pin === null) return continueSession('Enter your PIN.');
  if (!pin) return end(invalidPin);
  if (parts.length > 2) return end(invalidInput);

  const amount = await banking.getBalance(phoneNumber);
  if (!Number.isFinite(amount) || amount < 0) return end(invalidInput);
  return end(`Balance: KES ${amount.toFixed(2)}`);
}

async function statement(
  parts: string[],
  phoneNumber: string,
  banking: UssdBankingService,
): Promise<UssdResponse> {
  const pin = await verifiedPin(parts, phoneNumber, banking);
  if (pin === null) return continueSession('Enter your PIN.');
  if (!pin) return end(invalidPin);
  if (parts.length > 2) return end(invalidInput);

  const entries = await banking.getMiniStatement(phoneNumber, 5);
  if (!Array.isArray(entries) || entries.some((entry) => typeof entry !== 'string')) {
    return end(invalidInput);
  }
  return end(`Mini Statement${entries.length ? `\n${entries.slice(0, 5).join('\n')}` : '\nNo transactions.'}`);
}

async function deposit(
  parts: string[],
  phoneNumber: string,
  banking: UssdBankingService,
): Promise<UssdResponse> {
  const pin = await verifiedPin(parts, phoneNumber, banking);
  if (pin === null) return continueSession('Enter your PIN.');
  if (!pin) return end(invalidPin);
  if (parts.length === 2) return continueSession('Enter deposit amount in KES.');
  if (parts.length !== 3) return end(invalidInput);

  const amount = parseAmount(parts[2]);
  if (amount === null) return end('Enter a valid whole amount.');
  return end(await banking.requestDeposit(phoneNumber, amount));
}

async function transfer(
  parts: string[],
  phoneNumber: string,
  banking: UssdBankingService,
): Promise<UssdResponse> {
  const pin = await verifiedPin(parts, phoneNumber, banking);
  if (pin === null) return continueSession('Enter your PIN.');
  if (!pin) return end(invalidPin);
  if (parts.length === 2) return continueSession('Enter recipient phone number.');
  if (parts.length === 3) return continueSession('Enter transfer amount in KES.');
  if (parts.length !== 4) return end(invalidInput);

  let recipient: string;
  try {
    recipient = normalizePhoneNumber(parts[2]);
  } catch {
    return end('Enter a valid Kenyan phone number.');
  }
  if (recipient === phoneNumber) return end('You cannot send money to yourself.');

  const amount = parseAmount(parts[3]);
  if (amount === null) return end('Enter a valid whole amount.');
  return end(await banking.sendMoney(phoneNumber, recipient, amount));
}

async function verifiedPin(
  parts: string[],
  phoneNumber: string,
  banking: UssdBankingService,
): Promise<boolean | null> {
  if (parts.length === 1) return null;
  if (parts[1].length < 4 || parts[1].length > 6 || !/^\d+$/.test(parts[1])) {
    return false;
  }
  return banking.verifyPin(phoneNumber, parts[1]);
}

function parseAmount(value: string): number | null {
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function continueSession(response: string): UssdResponse {
  return { response: `CON ${response}`, action: 'CON' };
}

function end(response: string): UssdResponse {
  return { response: `END ${response}`, action: 'END' };
}
