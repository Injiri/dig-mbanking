import { describe, expect, it } from 'vitest'
import { emptyFilters, filterTransactions, money, parseAmount, statementCsv, validateAction } from './banking'
import { createDemoDashboard } from './demo'

describe('money handling', () => {
  it('uses integer minor units without floating-point rounding', () => {
    expect(parseAmount('0.29')).toBe(29)
    expect(parseAmount('1250.5')).toBe(125050)
    expect(parseAmount('100')).toBe(10000)
    expect(money(184050, 'USD')).toContain('1,840.50')
  })
  it.each(['0', '-1', '1.001', 'NaN', 'Infinity', '1e3', '', ' 10', '9999999999999999'])('rejects invalid amount %s', (value) => {
    expect(() => parseAmount(value)).toThrow()
  })
  it('validates M-Pesa currency and phone numbers', () => {
    expect(() => validateAction({ action: 'deposit', amount: 100, currency: 'USD', recipient: '0712345678' })).toThrow('KES only')
    expect(() => validateAction({ action: 'deposit', amount: 100, currency: 'KES', recipient: '123' })).toThrow('Kenyan')
    for (const recipient of ['0712345678', '0112345678', '+254712345678', '254112345678']) {
      expect(() => validateAction({ action: 'deposit', amount: 100, currency: 'KES', recipient })).not.toThrow()
    }
  })
  it('requires transfer recipient, loan purpose and bounded term', () => {
    expect(() => validateAction({ action: 'transfer', currency: 'KES', amount: 100, recipient: '  ' })).toThrow('recipient')
    expect(() => validateAction({ action: 'loan', currency: 'KES', amount: 100, purpose: '' })).toThrow('what your loan')
    expect(() => validateAction({ action: 'loan', currency: 'KES', amount: 100, purpose: 'School', termMonths: 61 })).toThrow('1 and 60')
  })
})

describe('transaction statements', () => {
  const transactions = createDemoDashboard().transactions
  it('combines text, type, status and currency filters', () => {
    const result = filterTransactions(transactions, { ...emptyFilters, search: 'm-pesa', type: 'deposit', status: 'pending', currency: 'KES' })
    expect(result).toHaveLength(1)
    expect(result[0].reference).toBe('KJN-10174')
  })
  it('filters inclusive UTC calendar dates and references', () => {
    const day = transactions[0].date.slice(0, 10)
    expect(filterTransactions(transactions, { ...emptyFilters, from: day, to: day })).toEqual([transactions[0]])
    expect(filterTransactions(transactions, { ...emptyFilters, search: 'kjn-10248' })).toEqual([transactions[0]])
    expect(filterTransactions(transactions, { ...emptyFilters, search: 'missing' })).toEqual([])
  })
  it('exports exact decimal amounts and escapes quotes, commas and spreadsheet formula injection', () => {
    const csv = statementCsv([{ ...transactions[0], description: '=SUM(1,2)\n"quoted"', member: ' @unsafe' }])
    expect(csv).toContain('"85000.00"')
    expect(csv).toContain(`"'=SUM(1,2)\n""quoted"""`)
    expect(csv).toContain(`"' @unsafe"`)
    expect(statementCsv([])).toContain('"Reference","Date"')
  })
})
