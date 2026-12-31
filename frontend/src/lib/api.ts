import type { BankingClient, Dashboard } from '../types'
import { validateAction } from './banking'
import { createDemoClient } from './demo'

export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function createBankingClient(baseUrl = import.meta.env.VITE_API_URL): BankingClient {
  if (!baseUrl?.trim()) return createDemoClient()
  const base = baseUrl.trim().replace(/\/+$/, '')
  async function request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    const csrf = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content
    const xsrfCookie = document.cookie.split('; ').find((cookie) => cookie.startsWith('XSRF-TOKEN='))?.slice('XSRF-TOKEN='.length)
    const response = await fetch(`${base}${path}`, {
      method,
      credentials: 'include',
      signal,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(csrf && method !== 'GET' ? { 'X-CSRF-TOKEN': csrf } : {}),
        ...(!csrf && xsrfCookie && method !== 'GET' ? { 'X-XSRF-TOKEN': decodeURIComponent(xsrfCookie) } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) {
      let message = `Banking service returned ${response.status}. Please try again.`
      if (response.status === 401) message = 'Please sign in to your banking session before using live mode.'
      if (response.status === 403) message = 'Your account does not have permission to perform this action.'
      if (response.status === 419) message = 'Your session has expired. Please sign in again.'
      if (![401, 403, 419].includes(response.status)) {
        const error: unknown = await response.json().catch(() => null)
        if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
          message = error.message
        }
      }
      throw new ApiError(message, response.status)
    }
    return response.json() as Promise<T>
  }
  return {
    demo: false,
    getDashboard: (signal) => request<Dashboard>('/dashboard', 'GET', undefined, signal),
    submitAction: (body) => {
      validateAction(body)
      return request('/banking/actions', 'POST', body)
    },
    reviewKyc: (id, decision) => request(`/admin/kyc/${encodeURIComponent(id)}`, 'PATCH', { decision }),
    reviewLoan: (id, decision) => request(`/admin/loans/${encodeURIComponent(id)}`, 'PATCH', { decision }),
  }
}
