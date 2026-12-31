import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBankingClient } from './api'
import { createDemoDashboard } from './demo'

afterEach(() => {
  vi.unstubAllGlobals()
  document.head.querySelector('meta[name="csrf-token"]')?.remove()
  document.cookie = 'XSRF-TOKEN=; Max-Age=0; path=/'
})

describe('live API client', () => {
  it('defaults to demo when no API URL is configured', () => {
    expect(createBankingClient('').demo).toBe(true)
    expect(createBankingClient('  ').demo).toBe(true)
  })
  it('loads a typed dashboard with session credentials and cancellation', async () => {
    const dashboard = createDemoDashboard()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(dashboard)))
    vi.stubGlobal('fetch', fetchMock)
    const signal = new AbortController().signal
    const client = createBankingClient('https://bank.example/api/')
    expect(client.demo).toBe(false)
    expect(await client.getDashboard(signal)).toEqual(dashboard)
    expect(fetchMock).toHaveBeenCalledWith('https://bank.example/api/dashboard', expect.objectContaining({ credentials: 'include', signal }))
  })
  it('sends typed actions and CSRF headers for session-protected mutations', async () => {
    const meta = document.createElement('meta')
    meta.name = 'csrf-token'
    meta.content = 'test-csrf-placeholder'
    document.head.append(meta)
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'Submitted' })))
    vi.stubGlobal('fetch', fetchMock)
    const request = { action: 'withdrawal' as const, currency: 'KES' as const, amount: 10000 }
    await createBankingClient('/api').submitAction(request)
    expect(fetchMock).toHaveBeenCalledWith('/api/banking/actions', expect.objectContaining({
      method: 'POST', body: JSON.stringify(request), headers: expect.objectContaining({ 'X-CSRF-TOKEN': 'test-csrf-placeholder' }),
    }))
  })
  it('encodes review IDs instead of interpolating path segments', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'Approved' })))
    vi.stubGlobal('fetch', fetchMock)
    await createBankingClient('/api').reviewKyc('id/with?query', 'approved')
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/kyc/id%2Fwith%3Fquery', expect.objectContaining({ method: 'PATCH', body: '{"decision":"approved"}' }))
  })
  it('supports Laravel XSRF cookies and trims the configured URL', async () => {
    document.cookie = 'XSRF-TOKEN=demo%3Dplaceholder; path=/'
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'Approved' })))
    vi.stubGlobal('fetch', fetchMock)
    await createBankingClient(' /api/ ').reviewLoan('application-1', 'approved')
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/loans/application-1', expect.objectContaining({
      headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'demo=placeholder' }),
    }))
  })
  it.each([[401, 'sign in'], [403, 'permission'], [419, 'expired'], [500, '500']])('surfaces HTTP %i without falling back to demo', async (status, message) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Not JSON', { status })))
    await expect(createBankingClient('/api').getDashboard()).rejects.toThrow(message)
  })
  it('surfaces validation errors and network failures', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{"message":"Daily limit exceeded"}', { status: 422 })).mockRejectedValueOnce(new TypeError('Network unavailable'))
    vi.stubGlobal('fetch', fetchMock)
    const client = createBankingClient('/api')
    await expect(client.getDashboard()).rejects.toThrow('Daily limit exceeded')
    await expect(client.getDashboard()).rejects.toThrow('Network unavailable')
  })
})
