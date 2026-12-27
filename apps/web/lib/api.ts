import type { BriefResponse, Instrument, PaginatedMarketData } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export class ApiClientError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Could not reach the API. Is it running?');
  }
  const body = (await response.json().catch(() => null)) as
    | T
    | { error?: { code?: string; message?: string } }
    | null;
  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiClientError(
      response.status,
      error?.code ?? 'REQUEST_FAILED',
      error?.message ?? `Request failed (${response.status}).`,
    );
  }
  return body as T;
}

export const api = {
  instruments: () => request<Instrument[]>('/instruments'),
  watchlist: () => request<Instrument[]>('/watchlist'),
  addToWatchlist: (symbol: string) =>
    request<Instrument>('/watchlist', { method: 'POST', body: JSON.stringify({ symbol }) }),
  removeFromWatchlist: (symbol: string) =>
    request<{ removed: boolean; symbol: string }>(`/watchlist/${encodeURIComponent(symbol)}`, {
      method: 'DELETE',
    }),
  brief: (date?: string) =>
    request<BriefResponse>(date ? `/brief?date=${encodeURIComponent(date)}` : '/brief'),
  marketData: (page = 1, limit = 20, symbol?: string) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (symbol) params.set('symbol', symbol);
    return request<PaginatedMarketData>(`/market-data?${params.toString()}`);
  },
};
