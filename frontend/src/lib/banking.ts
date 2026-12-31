import type { ActionRequest, Currency, Transaction } from '../types'

export function money(amount: number, currency: Currency = 'KES') {
  return new Intl.NumberFormat('en-KE', {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
  }).format(amount / 100)
}

export function parseAmount(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('Enter a positive amount with at most two decimal places.')
  const [whole, fraction = ''] = value.split('.')
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Enter a valid positive amount.')
  return amount
}

export function validateAction(request: ActionRequest) {
  if (!['deposit', 'transfer', 'withdrawal', 'loan', 'repayment'].includes(request.action)) {
    throw new Error('Unknown banking action.')
  }
  if (!['KES', 'USD'].includes(request.currency)) throw new Error('Unsupported currency.')
  if (!Number.isSafeInteger(request.amount) || request.amount <= 0) throw new Error('Enter a valid positive amount.')
  if (request.action === 'deposit' && request.currency !== 'KES') throw new Error('M-Pesa deposits are available in KES only.')
  if (request.action === 'deposit' && !/^(?:\+?254|0)[17]\d{8}$/.test(request.recipient ?? '')) {
    throw new Error('Enter a valid Kenyan M-Pesa number, e.g. 0712345678.')
  }
  if (request.action === 'transfer' && !request.recipient?.trim()) throw new Error('Enter a recipient account or phone number.')
  if (request.action === 'loan') {
    if (!request.purpose?.trim()) throw new Error('Tell us what your loan is for.')
    if (!Number.isInteger(request.termMonths) || request.termMonths! < 1 || request.termMonths! > 60) {
      throw new Error('Choose a repayment term between 1 and 60 months.')
    }
  }
  if (request.action === 'repayment' && !request.loanId) throw new Error('Choose a loan to repay.')
}

export interface TransactionFilters {
  search: string
  type: string
  status: string
  currency: string
  from: string
  to: string
}

export const emptyFilters: TransactionFilters = { search: '', type: '', status: '', currency: '', from: '', to: '' }

export function filterTransactions(transactions: Transaction[], filters: TransactionFilters) {
  const query = filters.search.trim().toLowerCase()
  return transactions.filter((item) => {
    const day = item.date.slice(0, 10)
    return (!query || `${item.description} ${item.reference} ${item.member}`.toLowerCase().includes(query))
      && (!filters.type || item.type === filters.type)
      && (!filters.status || item.status === filters.status)
      && (!filters.currency || item.currency === filters.currency)
      && (!filters.from || day >= filters.from)
      && (!filters.to || day <= filters.to)
  })
}

function csvCell(value: string) {
  const safe = /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

export function statementCsv(transactions: Transaction[]) {
  return [
    ['Reference', 'Date', 'Member', 'Description', 'Type', 'Status', 'Currency', 'Direction', 'Amount'],
    ...transactions.map((item) => [
      item.reference, item.date, item.member, item.description, item.type, item.status,
      item.currency, item.direction, (item.amount / 100).toFixed(2),
    ]),
  ].map((row) => row.map(csvCell).join(',')).join('\r\n')
}

export function exportStatement(transactions: Transaction[]) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', statementCsv(transactions)], { type: 'text/csv;charset=utf-8;' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `kijani-statement-${new Date().toISOString().slice(0, 10)}.csv`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
