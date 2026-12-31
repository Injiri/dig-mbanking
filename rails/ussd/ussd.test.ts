import { describe, expect, it, vi } from 'vitest';
import { handleUssdRequest, type UssdBankingService } from './index.js';

function createBanking(): UssdBankingService {
  return {
    verifyPin: vi.fn().mockResolvedValue(true),
    getBalance: vi.fn().mockResolvedValue(1200),
    getMiniStatement: vi.fn().mockResolvedValue(['Deposit KES 200']),
    requestDeposit: vi.fn().mockResolvedValue('Deposit prompt sent.'),
    sendMoney: vi.fn().mockResolvedValue('Transfer successful.'),
  };
}

const request = (text: string) => ({
  sessionId: 'session-1',
  phoneNumber: '0712345678',
  text,
});

describe('USSD banking menu', () => {
  it('shows a CON menu and supports returning to it', async () => {
    const banking = createBanking();
    await expect(handleUssdRequest(request(''), banking)).resolves.toMatchObject({
      action: 'CON',
      response: expect.stringContaining('1. Check Balance'),
    });
    await expect(handleUssdRequest(request('0'), banking)).resolves.toMatchObject({
      action: 'CON',
    });
  });

  it('checks the PIN before displaying a balance or statement', async () => {
    const banking = createBanking();
    await expect(handleUssdRequest(request('1'), banking)).resolves.toMatchObject({
      action: 'CON',
      response: 'CON Enter your PIN.',
    });
    await expect(handleUssdRequest(request('1*1234'), banking)).resolves.toMatchObject({
      action: 'END',
      response: 'END Balance: KES 1200.00',
    });
    await expect(handleUssdRequest(request('2*1234'), banking)).resolves.toMatchObject({
      action: 'END',
      response: 'END Mini Statement\nDeposit KES 200',
    });
    expect(banking.verifyPin).toHaveBeenCalledTimes(2);
  });

  it('rejects a bad PIN and prompts for a deposit amount', async () => {
    const banking = createBanking();
    vi.mocked(banking.verifyPin).mockResolvedValueOnce(false);
    await expect(handleUssdRequest(request('1*0000'), banking)).resolves.toMatchObject({
      action: 'END',
      response: 'END Invalid PIN.',
    });
    await expect(handleUssdRequest(request('3*1234'), banking)).resolves.toMatchObject({
      action: 'CON',
      response: 'CON Enter deposit amount in KES.',
    });
    await expect(handleUssdRequest(request('3*1234*500'), banking)).resolves.toMatchObject({
      action: 'END',
      response: 'END Deposit prompt sent.',
    });
  });

  it('validates recipient and amount before sending money', async () => {
    const banking = createBanking();
    await expect(handleUssdRequest(request('4*1234'), banking)).resolves.toMatchObject({
      action: 'CON',
      response: 'CON Enter recipient phone number.',
    });
    await expect(handleUssdRequest(request('4*1234*0712345678*50'), banking)).resolves.toMatchObject({
      action: 'END',
      response: 'END You cannot send money to yourself.',
    });
    await expect(handleUssdRequest(request('4*1234*0722222222*50'), banking)).resolves.toMatchObject({
      action: 'END',
      response: 'END Transfer successful.',
    });
    expect(banking.sendMoney).toHaveBeenCalledWith('254712345678', '254722222222', 50);
  });

  it('fails closed when services fail or a phone number is invalid', async () => {
    const banking = createBanking();
    vi.mocked(banking.getBalance).mockRejectedValueOnce(new Error('sensitive error'));
    await expect(handleUssdRequest(request('1*1234'), banking)).resolves.toMatchObject({
      action: 'END',
      response: 'END Unable to complete your request. Please try again later.',
    });
    await expect(handleUssdRequest({ ...request('1*1234'), phoneNumber: 'invalid' }, banking))
      .resolves.toMatchObject({ action: 'END', response: 'END Invalid phone number.' });
  });
});
