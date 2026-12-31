import type { BankingClient, Dashboard, ReviewStatus, Transaction } from '../types'
import { validateAction } from './banking'

function daysAgo(days: number) {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - days)
  date.setUTCHours(10, 30, 0, 0)
  return date.toISOString()
}

export function createDemoDashboard(): Dashboard {
  const transactions: Transaction[] = [
    { id: 'tx-1', member: 'Alex Mwangi', description: 'Salary · Acacia Technologies', reference: 'KJN-10248', date: daysAgo(0), type: 'deposit', status: 'completed', currency: 'KES', amount: 8500000, direction: 'credit' },
    { id: 'tx-2', member: 'Alex Mwangi', description: 'Sent to Grace Wanjiku', reference: 'KJN-10236', date: daysAgo(1), type: 'transfer', status: 'completed', currency: 'KES', amount: 450000, direction: 'debit' },
    { id: 'tx-3', member: 'Alex Mwangi', description: 'M-Pesa deposit', reference: 'KJN-10221', date: daysAgo(2), type: 'deposit', status: 'completed', currency: 'KES', amount: 1200000, direction: 'credit' },
    { id: 'tx-4', member: 'Alex Mwangi', description: 'Development loan repayment', reference: 'KJN-10203', date: daysAgo(3), type: 'repayment', status: 'completed', currency: 'KES', amount: 850000, direction: 'debit' },
    { id: 'tx-5', member: 'Alex Mwangi', description: 'Freelance · Studio North', reference: 'KJN-10195', date: daysAgo(4), type: 'deposit', status: 'completed', currency: 'USD', amount: 45000, direction: 'credit' },
    { id: 'tx-6', member: 'Alex Mwangi', description: 'Agent withdrawal · Westlands', reference: 'KJN-10182', date: daysAgo(5), type: 'withdrawal', status: 'completed', currency: 'KES', amount: 300000, direction: 'debit' },
    { id: 'tx-7', member: 'Alex Mwangi', description: 'M-Pesa deposit', reference: 'KJN-10174', date: daysAgo(6), type: 'deposit', status: 'pending', currency: 'KES', amount: 500000, direction: 'credit' },
    { id: 'tx-8', member: 'Alex Mwangi', description: 'Transfer · expired request', reference: 'KJN-10161', date: daysAgo(7), type: 'transfer', status: 'failed', currency: 'KES', amount: 200000, direction: 'debit' },
  ]
  return {
    user: { name: 'Alex Mwangi', initials: 'AM', memberNumber: 'KJN-004218', role: 'admin' },
    wallets: [
      { id: 'wallet-kes', currency: 'KES', balance: 24865000, accountNumber: '0124 8900 4218' },
      { id: 'wallet-usd', currency: 'USD', balance: 184050, accountNumber: '0124 8901 4218' },
    ],
    transactions,
    loans: [{ id: 'loan-1', name: 'Development loan', principal: 30000000, repaid: 19500000, currency: 'KES', nextPayment: 850000, dueDate: daysAgo(-12).slice(0, 10) }],
    ledger: [...transactions,
      { id: 'ledger-1', member: 'Grace Wanjiku', description: 'Member savings deposit', reference: 'KJN-10250', date: daysAgo(0), type: 'deposit', status: 'completed', currency: 'KES', amount: 2500000, direction: 'credit' },
      { id: 'ledger-2', member: 'Brian Otieno', description: 'Agent withdrawal', reference: 'KJN-10249', date: daysAgo(0), type: 'withdrawal', status: 'completed', currency: 'KES', amount: 1500000, direction: 'debit' },
    ],
    kyc: [
      { id: 'kyc-1', name: 'Grace Wanjiku', initials: 'GW', accountNumber: 'KJN-004219', submittedAt: daysAgo(0), documentType: 'National ID + proof of address', status: 'pending' },
      { id: 'kyc-2', name: 'Brian Otieno', initials: 'BO', accountNumber: 'KJN-004220', submittedAt: daysAgo(1), documentType: 'Passport + proof of address', status: 'pending' },
      { id: 'kyc-3', name: 'Faith Achieng', initials: 'FA', accountNumber: 'KJN-004221', submittedAt: daysAgo(2), documentType: 'National ID + proof of address', status: 'pending' },
    ],
    applications: [
      { id: 'application-1', name: 'David Kamau', purpose: 'Business expansion', amount: 45000000, currency: 'KES', termMonths: 24, submittedAt: daysAgo(0), status: 'pending' },
      { id: 'application-2', name: 'Mary Njeri', purpose: 'School fees', amount: 8500000, currency: 'KES', termMonths: 12, submittedAt: daysAgo(1), status: 'pending' },
    ],
    liquidity: { available: 1842500000, inflow: 11000000, outflow: 1500000, activeMembers: 4218 },
    updatedAt: new Date().toISOString(),
  }
}

export function createDemoClient(): BankingClient {
  const state = createDemoDashboard()
  let sequence = 10251
  function review(items: { id: string; status: ReviewStatus }[], id: string, decision: Exclude<ReviewStatus, 'pending'>) {
    if (!['approved', 'rejected'].includes(decision)) throw new Error('Invalid review decision.')
    const item = items.find((entry) => entry.id === id)
    if (!item || item.status !== 'pending') throw new Error('This application is no longer pending.')
    item.status = decision
    state.updatedAt = new Date().toISOString()
    return { message: `Application ${decision}. Demo records updated.` }
  }
  return {
    demo: true,
    async getDashboard() { return structuredClone(state) },
    async submitAction(request) {
      validateAction(request)
      const wallet = state.wallets.find((item) => item.currency === request.currency)
      if (!wallet) throw new Error('Wallet not found.')
      if (['transfer', 'withdrawal', 'repayment'].includes(request.action) && request.amount > wallet.balance) {
        throw new Error('Insufficient funds in this wallet.')
      }
      const loan = state.loans.find((item) => item.id === request.loanId)
      if (request.action === 'repayment') {
        if (!loan || loan.currency !== request.currency) throw new Error('Loan and wallet currency must match.')
        if (request.amount > loan.principal - loan.repaid) throw new Error('Amount exceeds your outstanding loan balance.')
      }
      const reference = `KJN-${sequence++}`
      const date = new Date().toISOString()
      if (request.action === 'loan') {
        state.applications.unshift({
          id: reference, name: state.user.name, purpose: request.purpose!,
          amount: request.amount, currency: request.currency, termMonths: request.termMonths!,
          submittedAt: date, status: 'pending',
        })
      } else {
        const transaction: Transaction = {
          id: reference, reference, member: state.user.name, date,
          type: request.action, currency: request.currency, amount: request.amount,
          direction: request.action === 'deposit' ? 'credit' : 'debit',
          status: request.action === 'deposit' ? 'pending' : 'completed',
          description: request.action === 'deposit' ? 'M-Pesa deposit'
            : request.action === 'transfer' ? `Sent to ${request.recipient}`
              : request.action === 'withdrawal' ? 'Wallet withdrawal' : 'Development loan repayment',
        }
        if (transaction.direction === 'debit') wallet.balance -= request.amount
        if (request.action === 'repayment') loan!.repaid += request.amount
        state.transactions.unshift(transaction)
        state.ledger.unshift(transaction)
        if (transaction.status === 'completed' && transaction.currency === 'KES') {
          state.liquidity.outflow += request.amount
          state.liquidity.available -= request.amount
        }
      }
      state.updatedAt = date
      return { message: request.action === 'deposit'
        ? 'Demo M-Pesa request created. Deposit is pending; no real money was moved.'
        : request.action === 'loan' ? 'Demo loan application submitted for review.'
          : 'Demo transaction completed. No real money was moved.' }
    },
    async reviewKyc(id, decision) { return review(state.kyc, id, decision) },
    async reviewLoan(id, decision) { return review(state.applications, id, decision) },
  }
}
