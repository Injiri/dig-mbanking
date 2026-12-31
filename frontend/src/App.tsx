import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { ActionRequest, BankingAction, BankingClient, Currency, Dashboard, KycApplication, LoanApplication, Transaction } from './types'
import { createBankingClient } from './lib/api'
import { emptyFilters, exportStatement, filterTransactions, money, parseAmount } from './lib/banking'
import './App.css'

const icons = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  arrows: 'M4 7h16m-4-4 4 4-4 4 M20 17H4m4-4-4 4 4 4',
  wallet: 'M3 7V5a2 2 0 0 1 2-2h14v4 M3 7h18v14H5a2 2 0 0 1-2-2V7z M16 11h5v6h-5z',
  loan: 'M3 21h18 M5 10v7m5-7v7m4-7v7m5-7v7 M2 7l10-5 10 5H2z',
  shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3z m-4 9 3 3 5-5',
  down: 'M12 3v14m-5-5 5 5 5-5 M4 17v4h16v-4',
  up: 'M12 21V7m-5 5 5-5 5 5 M4 7V3h16v4',
  send: 'M22 2 9 15m13-13-8 20-5-7-7-5 20-8z',
  plus: 'M12 5v14M5 12h14',
  chevron: 'm9 5 7 7-7 7',
  search: 'M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  close: 'm6 6 12 12 M6 18 18 6',
  refresh: 'M20 7a9 9 0 1 0 1 8 M20 2v5h-5',
  leaf: 'M20 3C8 1 2 8 5 15s13 7 15-12z M4 21 15 10',
  check: 'm5 12 4 4L19 6',
}
type IconName = keyof typeof icons
function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value))
}

function Badge({ status }: { status: string }) {
  return <span className={`badge ${status}`}><span />{status}</span>
}

function Panel({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="panel"><div className="panel-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>
}

function Transactions({ items, audit = false, compact = false, onViewAll }: { items: Transaction[]; audit?: boolean; compact?: boolean; onViewAll?: () => void }) {
  const [filters, setFilters] = useState(emptyFilters)
  const filtered = filterTransactions(items, filters)
  const visible = compact ? filtered.slice(0, 5) : filtered
  const invalidRange = Boolean(filters.from && filters.to && filters.from > filters.to)
  function setFilter(key: keyof typeof filters, value: string) {
    setFilters((previous) => ({ ...previous, [key]: value }))
  }
  return <Panel title={audit ? 'Ledger explorer' : 'Transaction history'} subtitle={audit ? 'An auditable view of every member movement.' : 'A little clarity for every shilling.'} action={
    <button className="button secondary small" onClick={() => exportStatement(filtered)} disabled={!filtered.length || invalidRange}><Icon name="down" size={16} />Export CSV</button>
  }>
    <div className="filters">
      <label className="search-field"><Icon name="search" size={17} /><input aria-label={audit ? 'Search ledger' : 'Search transactions'} placeholder={audit ? 'Search member, reference…' : 'Search transactions…'} value={filters.search} onChange={(event) => setFilter('search', event.target.value)} /></label>
      <select aria-label="Transaction type" value={filters.type} onChange={(event) => setFilter('type', event.target.value)}><option value="">All types</option><option value="deposit">Deposits</option><option value="transfer">Transfers</option><option value="withdrawal">Withdrawals</option><option value="repayment">Repayments</option></select>
      <select aria-label="Transaction status" value={filters.status} onChange={(event) => setFilter('status', event.target.value)}><option value="">All statuses</option><option value="completed">Completed</option><option value="pending">Pending</option><option value="failed">Failed</option></select>
      <select aria-label="Transaction currency" value={filters.currency} onChange={(event) => setFilter('currency', event.target.value)}><option value="">All currencies</option><option>KES</option><option>USD</option></select>
      {!compact && <><label className="date-filter">From<input aria-label="From date" type="date" value={filters.from} onChange={(event) => setFilter('from', event.target.value)} /></label><label className="date-filter">To<input aria-label="To date" type="date" value={filters.to} onChange={(event) => setFilter('to', event.target.value)} /></label></>}
      {Object.values(filters).some(Boolean) && <button className="text-button" onClick={() => setFilters(emptyFilters)}>Reset</button>}
    </div>
    {invalidRange && <p className="inline-error" role="alert">The end date must be on or after the start date.</p>}
    <div className="table-scroll"><table>
      <thead><tr><th>{audit ? 'Member / transaction' : 'Transaction'}</th><th>Date</th><th>Status</th><th className="amount-cell">Amount</th></tr></thead>
      <tbody>{visible.map((item) => <tr key={item.id}>
        <td><div className="transaction-info"><span className={`transaction-icon ${item.direction}`}><Icon name={item.direction === 'credit' ? 'down' : 'up'} size={18} /></span><div><strong>{audit ? item.member : item.description}</strong><small>{audit ? `${item.description} · ` : ''}{item.reference}</small></div></div></td>
        <td className="date-cell">{dateLabel(item.date)}</td><td><Badge status={item.status} /></td>
        <td className={`amount-cell ${item.direction === 'credit' ? 'positive' : ''}`}>{item.direction === 'credit' ? '+' : '−'}{money(item.amount, item.currency)}<small>{item.type}</small></td>
      </tr>)}</tbody>
    </table></div>
    {!visible.length && <div className="empty-state"><Icon name="search" size={28} /><h3>No transactions found</h3><p>Try another search or reset your filters.</p></div>}
    <div className="panel-footer"><span>Showing {visible.length} of {filtered.length} transactions</span>{compact && <button className="text-button" onClick={onViewAll}>View all transactions <Icon name="chevron" size={15} /></button>}{audit && <span>Read-only audit trail</span>}</div>
  </Panel>
}

function Modal({ title, subtitle, children, onClose, busy = false }: { title: string; subtitle: string; children: ReactNode; onClose: () => void; busy?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement as HTMLElement | null
    element?.showModal()
    return () => { element?.close(); previousFocus?.focus() }
  }, [])
  return <dialog ref={dialog} className="modal" aria-labelledby="modal-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="modal-heading"><div><h2 id="modal-title">{title}</h2><p>{subtitle}</p></div><button className="icon-button" aria-label="Close dialog" disabled={busy} onClick={onClose}><Icon name="close" /></button></div>
    {children}
  </dialog>
}

const actionLabels: Record<BankingAction, string> = {
  deposit: 'Deposit via M-Pesa', transfer: 'Send money', withdrawal: 'Withdraw funds', loan: 'Apply for a loan', repayment: 'Repay your loan',
}

function ActionDialog({ action, data, client, initialLoanId, onClose, onSuccess }: { action: BankingAction; data: Dashboard; client: BankingClient; initialLoanId?: string; onClose: () => void; onSuccess: (message: string) => void }) {
  const initialLoan = data.loans.find((loan) => loan.id === initialLoanId) ?? data.loans[0]
  const [currency, setCurrency] = useState<Currency>(action === 'repayment' ? initialLoan?.currency ?? 'KES' : 'KES')
  const [amount, setAmount] = useState('')
  const [recipient, setRecipient] = useState('')
  const [purpose, setPurpose] = useState('')
  const [term, setTerm] = useState('12')
  const [loanId, setLoanId] = useState(initialLoan?.id ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (submitting.current) return
    setError('')
    try {
      const request: ActionRequest = { action, currency, amount: parseAmount(amount), recipient: recipient.trim(), purpose: purpose.trim(), termMonths: Number(term), loanId }
      submitting.current = true
      setBusy(true)
      const result = await client.submitAction(request)
      onSuccess(result.message)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to complete your request. Please try again.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return <Modal title={actionLabels[action]} subtitle={client.demo ? 'Demo Mode · no real money will be moved.' : 'Securely submit to your banking service.'} onClose={onClose} busy={busy}>
    <form onSubmit={submit} className="action-form">
      <label>Wallet<select value={currency} onChange={(event) => setCurrency(event.target.value as Currency)} disabled={busy || action === 'deposit'}>{data.wallets.map((wallet) => <option key={wallet.id} value={wallet.currency}>{wallet.currency} · {money(wallet.balance, wallet.currency)} available</option>)}</select></label>
      <label>Amount ({currency})<input autoFocus inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} required disabled={busy} maxLength={14} /></label>
      {(action === 'deposit' || action === 'transfer') && <label>{action === 'deposit' ? 'M-Pesa phone number' : 'Recipient account or phone'}<input value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={action === 'deposit' ? '0712345678' : 'Account number or phone'} required disabled={busy} maxLength={80} /></label>}
      {action === 'loan' && <><label>Loan purpose<input value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder="e.g. Business expansion" required maxLength={160} disabled={busy} /></label><label>Repayment term (months)<input type="number" min="1" max="60" value={term} onChange={(event) => setTerm(event.target.value)} required disabled={busy} /></label></>}
      {action === 'repayment' && <label>Loan<select value={loanId} onChange={(event) => { setLoanId(event.target.value); const loan = data.loans.find((item) => item.id === event.target.value); if (loan) setCurrency(loan.currency) }} required disabled={busy}><option value="">Choose a loan</option>{data.loans.filter((loan) => loan.repaid < loan.principal).map((loan) => <option key={loan.id} value={loan.id}>{loan.name} · {money(loan.principal - loan.repaid, loan.currency)} outstanding</option>)}</select></label>}
      {action === 'deposit' && <p className="form-note">An M-Pesa prompt is requested on your phone in live mode. Your balance changes only after confirmed settlement.</p>}
      {action === 'loan' && <p className="form-note">Subject to eligibility and approval. Applying does not disburse funds.</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Submitting…' : action === 'loan' ? 'Submit application' : 'Confirm request'}<Icon name="chevron" size={16} /></button></div>
    </form>
  </Modal>
}

type Review = { kind: 'kyc'; item: KycApplication } | { kind: 'loan'; item: LoanApplication }
function ReviewDialog({ review, client, onClose, onSuccess }: { review: Review; client: BankingClient; onClose: () => void; onSuccess: (message: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  async function decide(decision: 'approved' | 'rejected') {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const result = await (review.kind === 'kyc' ? client.reviewKyc(review.item.id, decision) : client.reviewLoan(review.item.id, decision))
      onSuccess(result.message)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save review.')
    } finally { submitting.current = false; setBusy(false) }
  }
  return <Modal title={review.kind === 'kyc' ? 'KYC verification' : 'Loan application review'} subtitle={review.item.name} onClose={onClose} busy={busy}>
    <dl className="review-details"><div><dt>Application reference</dt><dd>{review.item.id}</dd></div><div><dt>Submitted</dt><dd>{dateLabel(review.item.submittedAt)}</dd></div>
      {review.kind === 'kyc' ? <><div><dt>Member number</dt><dd>{review.item.accountNumber}</dd></div><div><dt>Documents submitted</dt><dd>{review.item.documentType}</dd></div></> : <><div><dt>Purpose</dt><dd>{review.item.purpose}</dd></div><div><dt>Requested amount</dt><dd>{money(review.item.amount, review.item.currency)}</dd></div><div><dt>Term</dt><dd>{review.item.termMonths} months</dd></div></>}
    </dl>
    <p className="form-note">{client.demo ? 'Demo review only. Document contents and credit checks are simulated; no funds are disbursed.' : 'Verify documents and complete required checks in your authorized back-office system before approving. Approval does not itself confirm disbursement.'}</p>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="modal-footer"><button className="button danger" disabled={busy} onClick={() => void decide('rejected')}>Reject</button><button className="button primary" disabled={busy} onClick={() => void decide('approved')}>{busy ? 'Saving…' : 'Approve'}<Icon name="check" size={16} /></button></div>
  </Modal>
}

function KycQueue({ data, onReview }: { data: Dashboard; onReview: (review: Review) => void }) {
  return <Panel title="KYC verification queue" subtitle={`${data.kyc.filter((item) => item.status === 'pending').length} members awaiting your review`}>
    <div className="queue">{data.kyc.map((item) => <div className="queue-row" key={item.id}><span className="avatar soft">{item.initials}</span><div className="queue-person"><strong>{item.name}</strong><small>{item.accountNumber} · {dateLabel(item.submittedAt)}</small></div>{item.status === 'pending' ? <button className="button secondary small" onClick={() => onReview({ kind: 'kyc', item })}>Review<Icon name="chevron" size={14} /></button> : <Badge status={item.status} />}</div>)}</div>
    {!data.kyc.length && <div className="empty-state"><h3>All caught up</h3><p>No KYC applications to review.</p></div>}
    <div className="panel-footer"><Icon name="shield" size={15} /><span>Member verification & compliance</span></div>
  </Panel>
}

function LoanQueue({ data, onReview }: { data: Dashboard; onReview: (review: Review) => void }) {
  return <Panel title="Loan approval workflow" subtitle={`${data.applications.filter((item) => item.status === 'pending').length} applications awaiting a decision`}>
    <div className="queue">{data.applications.map((item) => <div className="loan-application" key={item.id}><div><strong>{item.name}</strong><small>{item.purpose} · {item.termMonths} months</small></div><div className="loan-application-end"><strong>{money(item.amount, item.currency)}</strong>{item.status === 'pending' ? <button className="text-button" onClick={() => onReview({ kind: 'loan', item })}>Review application <Icon name="chevron" size={14} /></button> : <Badge status={item.status} />}</div></div>)}</div>
    {!data.applications.length && <div className="empty-state"><h3>No loan applications</h3><p>New applications will appear here.</p></div>}
    <div className="panel-footer"><span>Approval decisions are recorded; disbursement is separate.</span></div>
  </Panel>
}

function Loans({ data, onRepay }: { data: Dashboard; onRepay: (loanId: string) => void }) {
  return <Panel title="Your loans" subtitle="Steady steps towards your next big thing.">
    {!data.loans.length && <div className="empty-state"><h3>No active loans</h3><p>Apply for a loan to support your next goal.</p></div>}
    {data.loans.map((loan) => {
      const progress = loan.principal > 0 ? Math.min(100, Math.max(0, Math.round(loan.repaid / loan.principal * 100))) : 0
      return <div className="loan-card" key={loan.id}><div className="loan-title"><span className="transaction-icon credit"><Icon name="loan" /></span><div><h3>{loan.name}</h3><p>{loan.id} · {money(loan.principal, loan.currency)}</p></div><span className="loan-percent">{progress}%<small>repaid</small></span></div>
        <progress value={progress} max={100} aria-label={`${loan.name} repayment progress`} />
        <div className="loan-numbers"><span>Repaid<strong>{money(loan.repaid, loan.currency)}</strong></span><span>Remaining<strong>{money(Math.max(0, loan.principal - loan.repaid), loan.currency)}</strong></span></div>
        <div className="repayment-note"><div><small>{progress === 100 ? 'Fully repaid' : `Next payment · ${dateLabel(loan.dueDate)}`}</small><strong>{progress === 100 ? 'Well done!' : money(loan.nextPayment, loan.currency)}</strong></div><button className="button secondary small" onClick={() => onRepay(loan.id)} disabled={progress === 100}>Repay loan<Icon name="chevron" size={14} /></button></div>
      </div>
    })}
    {data.applications.filter((item) => item.name === data.user.name).map((item) => <div className="member-application" key={item.id}><div><strong>{item.purpose}</strong><small>{money(item.amount, item.currency)} · {item.termMonths} months</small></div><Badge status={item.status} /></div>)}
  </Panel>
}

export default function App({ client: suppliedClient }: { client?: BankingClient }) {
  const [client] = useState(() => suppliedClient ?? createBankingClient())
  const [data, setData] = useState<Dashboard | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<'customer' | 'admin'>('customer')
  const [page, setPage] = useState('overview')
  const [action, setAction] = useState<BankingAction | null>(null)
  const [selectedLoanId, setSelectedLoanId] = useState<string>()
  const [review, setReview] = useState<Review | null>(null)
  const [notice, setNotice] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    client.getDashboard(controller.signal).then((nextData) => {
      if (!controller.signal.aborted) { setData(nextData); setError('') }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Banking service is unavailable.')
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [client, refreshVersion])
  const canAdmin = Boolean(data && ['admin', 'teller'].includes(data.user.role))
  const admin = mode === 'admin' && canAdmin
  function switchMode(next: 'customer' | 'admin') { setMode(next); setPage('overview') }
  function repayLoan(loanId: string) { setSelectedLoanId(loanId); setAction('repayment') }
  function reload() { setLoading(true); setError(''); setRefreshVersion((version) => version + 1) }
  function success(message: string) { setAction(null); setReview(null); setNotice(message); reload() }
  const nav: { id: string; label: string; icon: IconName }[] = admin
    ? [{ id: 'overview', label: 'Console overview', icon: 'grid' }, { id: 'kyc', label: 'KYC verification', icon: 'shield' }, { id: 'transactions', label: 'Ledger explorer', icon: 'arrows' }, { id: 'loans', label: 'Loan approvals', icon: 'loan' }]
    : [{ id: 'overview', label: 'Overview', icon: 'grid' }, { id: 'transactions', label: 'Transactions', icon: 'arrows' }, { id: 'loans', label: 'My loans', icon: 'loan' }]
  const pageTitle = nav.find((item) => item.id === page)?.label ?? 'Overview'
  return <div className="app-shell">
    <aside className="sidebar"><a href="#main" className="brand" aria-label="Kijani banking — skip to main content"><span className="brand-icon"><Icon name="leaf" size={25} /></span><span>kijani<span className="brand-subtitle">BANKING, TOGETHER.</span></span></a>
      <div className="workspace-label">{admin ? 'WORKSPACE' : 'YOUR BANKING'}</div>
      <nav aria-label="Main navigation">{nav.map((item) => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} aria-label={item.label} aria-current={page === item.id ? 'page' : undefined} onClick={() => setPage(item.id)}><Icon name={item.icon} /><span>{item.label}</span>{item.id === 'kyc' && data && <span className="nav-count">{data.kyc.filter((entry) => entry.status === 'pending').length}</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="community-card"><span className="community-symbol">✳</span><h3>Growing, together.</h3><p>Small steps. Shared dreams.<br />A brighter financial future.</p><span className="community-tag">YOUR SACCO. YOUR PEOPLE.</span></div><div className="sidebar-security"><Icon name="shield" size={17} /><span>{client.demo ? 'Safe demo environment' : 'Session-based banking'}</span></div></div>
    </aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumb">Personal banking<span>/</span><strong>{admin ? 'Teller & Admin' : pageTitle}</strong></div><div className="topbar-right"><span className={`mode-badge ${client.demo ? '' : 'live'}`}><span />{client.demo ? 'Demo Mode' : 'Live API'}</span><span className="avatar">{data?.user.initials ?? '··'}</span></div></header>
      <main id="main" className="main-content">
        <div className="workspace-switch" aria-label="Banking workspace"><button className={!admin ? 'selected' : ''} aria-pressed={!admin} onClick={() => switchMode('customer')}><Icon name="wallet" size={16} />Customer banking</button>{canAdmin && <button className={admin ? 'selected' : ''} aria-pressed={admin} onClick={() => switchMode('admin')}><Icon name="shield" size={16} />Teller / Admin</button>}</div>
        <div className="page-heading"><div><p className="eyebrow">{admin ? 'THE BIG PICTURE' : 'MAKE ROOM FOR POSSIBILITY'}</p><h1>{admin ? page === 'overview' ? 'Your daily command centre' : pageTitle : page === 'overview' ? `Good to see you, ${data?.user.name.split(' ')[0] ?? 'there'}` : pageTitle}<span className="heading-dot">.</span></h1><p>{admin ? 'Healthy books. Happy members. Everything in one place.' : 'Here’s where you stand. And where you can go next.'}</p></div><button className="button secondary small refresh-button" disabled={loading} onClick={reload} aria-label="Refresh dashboard"><Icon name="refresh" size={16} />{loading ? 'Loading…' : 'Refresh'}</button></div>
        {client.demo && <div className="demo-banner"><span className="demo-spark">✦</span><p><strong>A little preview of what’s possible.</strong> Explore freely — this is demo data, not real money.</p><span className="demo-banner-tag">READY TO EXPLORE</span></div>}
        {notice && <div className="notice" role="status"><Icon name="check" size={18} /><span>{notice}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice('')}><Icon name="close" size={16} /></button></div>}
        {error && <div className="error-banner" role="alert"><strong>{data ? 'Could not refresh your data.' : 'Unable to load banking data.'}</strong><p>{error}</p><button className="button secondary small" onClick={reload} disabled={loading}>Try again</button></div>}
        {!data && loading && <div className="loading-state" role="status">Loading your banking workspace…</div>}
        {data && <>
          {admin ? <>
            {page === 'overview' && <><div className="kpi-grid">{[
              { label: 'Available liquidity', value: money(data.liquidity.available), detail: 'KES · across the SACCO', icon: 'wallet' as const },
              { label: 'Today’s inflow', value: money(data.liquidity.inflow), detail: 'KES · settled credits', icon: 'down' as const },
              { label: 'Today’s outflow', value: money(data.liquidity.outflow), detail: 'KES · settled debits', icon: 'up' as const },
              { label: 'Active members', value: data.liquidity.activeMembers.toLocaleString(), detail: `${data.kyc.filter((item) => item.status === 'pending').length} awaiting verification`, icon: 'shield' as const },
            ].map((kpi) => <div className="kpi-card" key={kpi.label}><span className="kpi-icon"><Icon name={kpi.icon} /></span><p>{kpi.label}</p><h2>{kpi.value}</h2><small>{kpi.detail}</small></div>)}</div><div className="admin-queues"><KycQueue data={data} onReview={setReview} /><LoanQueue data={data} onReview={setReview} /></div><Transactions items={data.ledger} audit compact onViewAll={() => setPage('transactions')} /></>}
            {page === 'kyc' && <KycQueue data={data} onReview={setReview} />}
            {page === 'loans' && <LoanQueue data={data} onReview={setReview} />}
            {page === 'transactions' && <Transactions items={data.ledger} audit />}
          </> : <>
            {page === 'overview' && <><div className="wallet-grid">{data.wallets.map((wallet, index) => <section className={`wallet-card ${index === 0 ? 'primary-wallet' : 'secondary-wallet'}`} key={wallet.id}><div className="wallet-top"><span><span className="currency-symbol">{wallet.currency === 'KES' ? 'K' : '$'}</span>{wallet.currency === 'KES' ? 'Kenya Shilling' : 'US Dollar'} wallet</span><span className="wallet-currency">{wallet.currency}</span></div><p className="wallet-label">AVAILABLE BALANCE</p><h2>{money(wallet.balance, wallet.currency)}</h2><div className="wallet-bottom"><span>{wallet.accountNumber}</span><span><Icon name="shield" size={14} />{client.demo ? 'Demo account' : 'Member account'}</span></div><span className="wallet-decoration" /></section>)}</div>
              <section className="quick-actions" aria-label="Quick actions">{([
                ['deposit', 'Deposit via M-Pesa', 'Top up your wallet', 'plus'],
                ['transfer', 'Send money', 'To someone, anywhere', 'send'],
                ['withdrawal', 'Withdraw', 'Your money, on hand', 'up'],
                ['loan', 'Apply for a loan', 'Give your goals a boost', 'loan'],
              ] as const).map(([key, title, subtitle, icon]) => <button key={key} className="quick-action" aria-label={title} onClick={() => setAction(key)}><span className={`quick-icon ${key}`}><Icon name={icon} size={21} /></span><span><strong>{title}</strong><small>{subtitle}</small></span><Icon name="chevron" size={16} /></button>)}</section>
              <div className="customer-grid"><Transactions items={data.transactions} compact onViewAll={() => setPage('transactions')} /><div className="right-column"><Loans data={data} onRepay={repayLoan} /><div className="goal-card"><span className="goal-illustration">↗</span><p>BUILT FOR YOUR NEXT CHAPTER</p><h2>Big dreams.<br />A little head start.</h2><p>Flexible SACCO loans that grow with your ambitions.</p><button className="text-button" onClick={() => setAction('loan')}>Explore a loan<Icon name="chevron" size={16} /></button></div></div></div>
            </>}
            {page === 'transactions' && <Transactions items={data.transactions} />}
            {page === 'loans' && <><div className="section-action"><button className="button primary" onClick={() => setAction('loan')}><Icon name="plus" size={17} />Apply for a loan</button></div><Loans data={data} onRepay={repayLoan} /></>}
          </>}
          <footer className="page-footer"><span><Icon name="shield" size={14} />{client.demo ? 'Demo data resets when you reload this page.' : `Member ${data.user.memberNumber}`}</span><span>Last updated {new Date(data.updatedAt).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })} · Kijani Digital Banking</span></footer>
          {action && <ActionDialog action={action} data={data} client={client} initialLoanId={selectedLoanId} onClose={() => setAction(null)} onSuccess={success} />}
          {review && <ReviewDialog review={review} client={client} onClose={() => setReview(null)} onSuccess={success} />}
        </>}
      </main>
    </div>
  </div>
}
