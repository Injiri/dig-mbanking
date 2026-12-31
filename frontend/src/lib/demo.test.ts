import { describe, expect, it } from 'vitest'
import { createDemoClient } from './demo'

describe('demo banking client', () => {
  it('returns independent snapshots and isolates demo sessions', async () => {
    const client = createDemoClient()
    const data = await client.getDashboard()
    data.wallets[0].balance = 0
    expect((await client.getDashboard()).wallets[0].balance).toBe(24865000)
    expect((await createDemoClient().getDashboard()).wallets[0].balance).toBe(24865000)
  })
  it('records M-Pesa requests as pending without crediting unconfirmed money', async () => {
    const client = createDemoClient()
    await client.submitAction({ action: 'deposit', currency: 'KES', amount: 125000, recipient: '0712345678' })
    const data = await client.getDashboard()
    expect(data.wallets[0].balance).toBe(24865000)
    expect(data.transactions[0].status).toBe('pending')
    expect(data.transactions[0].amount).toBe(125000)
    expect(data.ledger[0]).toEqual(data.transactions[0])
    expect(data.liquidity.inflow).toBe(11000000)
  })
  it('debits the selected wallet once and updates the audit ledger and daily outflow', async () => {
    const client = createDemoClient()
    await client.submitAction({ action: 'transfer', currency: 'KES', amount: 450000, recipient: 'Grace' })
    const data = await client.getDashboard()
    expect(data.wallets[0].balance).toBe(24415000)
    expect(data.transactions[0].status).toBe('completed')
    expect(data.liquidity.outflow).toBe(1950000)
    expect(data.liquidity.available).toBe(1842050000)
    expect(data.ledger[0].reference).toBe(data.transactions[0].reference)
  })
  it('rejects insufficient funds without changing any records', async () => {
    const client = createDemoClient()
    const before = await client.getDashboard()
    await expect(client.submitAction({ action: 'withdrawal', currency: 'USD', amount: 200000 })).rejects.toThrow('Insufficient funds')
    expect(await client.getDashboard()).toEqual(before)
  })
  it('repays loans without overpayment or currency mismatch', async () => {
    const client = createDemoClient()
    await expect(client.submitAction({ action: 'repayment', currency: 'USD', amount: 100, loanId: 'loan-1' })).rejects.toThrow('currency')
    await expect(client.submitAction({ action: 'repayment', currency: 'KES', amount: 10500001, loanId: 'loan-1' })).rejects.toThrow('outstanding')
    await client.submitAction({ action: 'repayment', currency: 'KES', amount: 850000, loanId: 'loan-1' })
    expect((await client.getDashboard()).loans[0].repaid).toBe(20350000)
  })
  it('submits a loan for review without immediate disbursement', async () => {
    const client = createDemoClient()
    await client.submitAction({ action: 'loan', currency: 'KES', amount: 10000000, purpose: 'Equipment', termMonths: 12 })
    const data = await client.getDashboard()
    expect(data.applications[0]).toMatchObject({ purpose: 'Equipment', status: 'pending', name: 'Alex Mwangi' })
    expect(data.wallets[0].balance).toBe(24865000)
    await client.reviewLoan(data.applications[0].id, 'approved')
    expect((await client.getDashboard()).wallets[0].balance).toBe(24865000)
  })
  it('records KYC and loan decisions and rejects duplicate reviews', async () => {
    const client = createDemoClient()
    await client.reviewKyc('kyc-1', 'approved')
    await client.reviewLoan('application-1', 'rejected')
    expect((await client.getDashboard()).kyc[0].status).toBe('approved')
    expect((await client.getDashboard()).applications[0].status).toBe('rejected')
    await expect(client.reviewKyc('kyc-1', 'rejected')).rejects.toThrow('no longer pending')
    await expect(client.reviewLoan('unknown', 'approved')).rejects.toThrow('no longer pending')
  })
})
