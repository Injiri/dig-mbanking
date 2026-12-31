export type Currency = 'KES' | 'USD'
export type TransactionType = 'deposit' | 'transfer' | 'withdrawal' | 'repayment'
export type TransactionStatus = 'completed' | 'pending' | 'failed'
export type ReviewStatus = 'pending' | 'approved' | 'rejected'
export type BankingAction = 'deposit' | 'transfer' | 'withdrawal' | 'loan' | 'repayment'

export interface Wallet {
  id: string
  currency: Currency
  balance: number
  accountNumber: string
}

export interface Transaction {
  id: string
  member: string
  description: string
  reference: string
  date: string
  type: TransactionType
  status: TransactionStatus
  currency: Currency
  amount: number
  direction: 'credit' | 'debit'
}

export interface Loan {
  id: string
  name: string
  principal: number
  repaid: number
  currency: Currency
  nextPayment: number
  dueDate: string
}

export interface KycApplication {
  id: string
  name: string
  initials: string
  accountNumber: string
  submittedAt: string
  documentType: string
  status: ReviewStatus
}

export interface LoanApplication {
  id: string
  name: string
  purpose: string
  amount: number
  currency: Currency
  termMonths: number
  submittedAt: string
  status: ReviewStatus
}

export interface Dashboard {
  user: { name: string; initials: string; memberNumber: string; role: 'customer' | 'teller' | 'admin' }
  wallets: Wallet[]
  transactions: Transaction[]
  loans: Loan[]
  ledger: Transaction[]
  kyc: KycApplication[]
  applications: LoanApplication[]
  liquidity: { available: number; inflow: number; outflow: number; activeMembers: number }
  updatedAt: string
}

export interface ActionRequest {
  action: BankingAction
  currency: Currency
  amount: number
  recipient?: string
  purpose?: string
  termMonths?: number
  loanId?: string
}

export interface ActionResult {
  message: string
}

export interface BankingClient {
  readonly demo: boolean
  getDashboard: (signal?: AbortSignal) => Promise<Dashboard>
  submitAction: (request: ActionRequest) => Promise<ActionResult>
  reviewKyc: (id: string, decision: Exclude<ReviewStatus, 'pending'>) => Promise<ActionResult>
  reviewLoan: (id: string, decision: Exclude<ReviewStatus, 'pending'>) => Promise<ActionResult>
}
