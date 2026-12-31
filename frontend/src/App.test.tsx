import { beforeAll, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { createDemoClient } from './lib/demo'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})

async function renderApp() {
  const client = createDemoClient()
  const user = userEvent.setup()
  render(<App client={client} />)
  await screen.findByRole('heading', { name: 'Good to see you, Alex.' })
  return { client, user }
}

describe('customer banking', () => {
  it('shows both wallets, quick actions and loan progress', async () => {
    await renderApp()
    expect(screen.getByText('KES 248,650.00')).toBeInTheDocument()
    expect(screen.getByText('USD 1,840.50')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Deposit via M-Pesa/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Transactions' })).toHaveAttribute('aria-label', 'Transactions')
    expect(screen.getByRole('link', { name: /skip to main content/ })).toHaveAttribute('href', '#main')
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '65')
  })
  it('filters transaction history and exports only matching rows', async () => {
    const { user } = await renderApp()
    const createUrl = vi.fn().mockReturnValue('blob:statement')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await user.click(screen.getByRole('button', { name: /View all transactions/ }))
    await user.selectOptions(screen.getByLabelText('Transaction status'), 'pending')
    expect(screen.getByText('KJN-10174')).toBeInTheDocument()
    expect(screen.queryByText('KJN-10248')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Export CSV/ }))
    expect(createUrl).toHaveBeenCalledOnce()
    expect(click).toHaveBeenCalledOnce()
    click.mockRestore()
    vi.unstubAllGlobals()
    await user.type(screen.getByRole('textbox', { name: 'Search transactions' }), 'nonexistent')
    expect(screen.getByText('No transactions found')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Export CSV/ })).toBeDisabled()
  })
  it('submits a transfer, refreshes the balance and closes the dialog', async () => {
    const { user, client } = await renderApp()
    await user.click(screen.getByRole('button', { name: /Send money/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Amount (KES)'), '4500')
    await user.type(within(dialog).getByLabelText('Recipient account or phone'), 'Grace')
    await user.click(within(dialog).getByRole('button', { name: /Confirm request/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('KES 244,150.00')).toBeInTheDocument()
    expect((await client.getDashboard()).transactions[0].description).toBe('Sent to Grace')
  })
  it('keeps failed requests in the dialog without changing balances', async () => {
    const { user, client } = await renderApp()
    await user.click(screen.getByRole('button', { name: 'Withdraw' }))
    await user.type(screen.getByLabelText('Amount (KES)'), '999999')
    await user.click(screen.getByRole('button', { name: /Confirm request/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Insufficient funds')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect((await client.getDashboard()).wallets[0].balance).toBe(24865000)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('submits a loan application and displays its pending status', async () => {
    const { user } = await renderApp()
    await user.click(screen.getByRole('button', { name: 'Apply for a loan' }))
    await user.type(screen.getByLabelText('Amount (KES)'), '100000')
    await user.type(screen.getByLabelText('Loan purpose'), 'Equipment')
    await user.click(screen.getByRole('button', { name: /Submit application/ }))
    expect(await screen.findByText('Equipment')).toBeInTheDocument()
  })
  it('repays the clicked loan and selects its currency when multiple loans exist', async () => {
    const client = createDemoClient()
    const data = await client.getDashboard()
    data.loans.push({ ...data.loans[0], id: 'loan-usd', name: 'Education loan', currency: 'USD', principal: 150000, repaid: 50000 })
    const submitAction = vi.fn().mockResolvedValue({ message: 'Repayment completed.' })
    const user = userEvent.setup()
    render(<App client={{ ...client, getDashboard: async () => data, submitAction }} />)
    await screen.findByRole('heading', { name: 'Education loan' })
    await user.click(screen.getAllByRole('button', { name: 'Repay loan' })[1])
    expect(screen.getByLabelText('Loan')).toHaveValue('loan-usd')
    expect(screen.getByLabelText('Wallet')).toHaveValue('USD')
    await user.type(screen.getByLabelText('Amount (USD)'), '100')
    await user.click(screen.getByRole('button', { name: /Confirm request/ }))
    expect(submitAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'repayment', loanId: 'loan-usd', currency: 'USD', amount: 10000 }))
    await screen.findByText('Repayment completed.')
  })
})

describe('teller and admin', () => {
  it('reviews KYC, records the decision and updates queue counts', async () => {
    const { user, client } = await renderApp()
    await user.click(screen.getByRole('button', { name: 'Teller / Admin' }))
    expect(screen.getByRole('heading', { name: 'Your daily command centre.' })).toBeInTheDocument()
    expect(screen.getByText('Available liquidity')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Review' })[0])
    expect(screen.getByRole('dialog')).toHaveTextContent('National ID + proof of address')
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect((await client.getDashboard()).kyc[0].status).toBe('approved')
    expect(screen.getByText('2 members awaiting your review')).toBeInTheDocument()
  })
  it('rejects a loan application and explores member ledger entries', async () => {
    const { user, client } = await renderApp()
    await user.click(screen.getByRole('button', { name: 'Teller / Admin' }))
    await user.click(screen.getAllByRole('button', { name: 'Review application' })[0])
    expect(screen.getByRole('dialog')).toHaveTextContent('Business expansion')
    await user.click(screen.getByRole('button', { name: 'Reject' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect((await client.getDashboard()).applications[0].status).toBe('rejected')
    await user.click(screen.getByRole('button', { name: 'Ledger explorer' }))
    await user.type(screen.getByLabelText('Search ledger'), 'Brian')
    expect(screen.getByText('Brian Otieno')).toBeInTheDocument()
    expect(screen.queryByText('KJN-10248')).not.toBeInTheDocument()
  })
  it('does not expose admin navigation to customer roles', async () => {
    const client = createDemoClient()
    const data = await client.getDashboard()
    data.user.role = 'customer'
    render(<App client={{ ...client, demo: false, getDashboard: async () => data }} />)
    await screen.findByText('KES 248,650.00')
    expect(screen.queryByRole('button', { name: 'Teller / Admin' })).not.toBeInTheDocument()
    expect(screen.getByText('Live API')).toBeInTheDocument()
  })
  it('shows live service errors and retries without demo fallback', async () => {
    const client = createDemoClient()
    const getDashboard = vi.fn().mockRejectedValueOnce(new Error('Please sign in.')).mockImplementation(() => client.getDashboard())
    const user = userEvent.setup()
    render(<App client={{ ...client, demo: false, getDashboard }} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in.')
    expect(screen.queryByText('KES 248,650.00')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('KES 248,650.00')).toBeInTheDocument()
  })
})
