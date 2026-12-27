import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Db, InstrumentDto } from '../src/lib/db';
import type { InstrumentWithRows, MarketRow } from '../src/modules/brief/brief-engine';

const INSTRUMENTS: (InstrumentDto & { id: number })[] = [
  { id: 1, symbol: 'ALPHAENG', name: 'Alpha Engineering Ltd', sector: 'Capital Goods' },
  { id: 2, symbol: 'BETAPHAR', name: 'Beta Pharmaceuticals Ltd', sector: 'Healthcare' },
];

function history(currentClose: string, priorCount = 20): MarketRow[] {
  const rows: MarketRow[] = [];
  for (let i = 0; i < priorCount; i += 1) {
    rows.push({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, close: '100.00', volume: 1000 });
  }
  rows.push({ date: '2026-12-17', close: currentClose, volume: 1000 });
  return rows;
}

class FakeDb implements Db {
  watchlist = new Set<number>();
  failNext = false;

  private guard() {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('connection refused: postgresql://secret@host/db');
    }
  }
  async listInstruments() {
    this.guard();
    return INSTRUMENTS.map(({ symbol, name, sector }) => ({ symbol, name, sector }));
  }
  async listWatchlist() {
    return INSTRUMENTS.filter((i) => this.watchlist.has(i.id)).map(
      ({ symbol, name, sector }) => ({ symbol, name, sector }),
    );
  }
  async findInstrument(symbol: string) {
    return INSTRUMENTS.find((i) => i.symbol === symbol) ?? null;
  }
  async addToWatchlist(instrumentId: number) {
    if (this.watchlist.has(instrumentId)) return 'exists' as const;
    this.watchlist.add(instrumentId);
    return 'created' as const;
  }
  async removeFromWatchlist(symbol: string) {
    const found = INSTRUMENTS.find((i) => i.symbol === symbol);
    return found ? this.watchlist.delete(found.id) : false;
  }
  async latestMarketDate() {
    return '2026-12-17';
  }
  async marketDateExists(date: string) {
    return date === '2026-12-17' || date === '2026-12-16';
  }
  async watchlistWithRows(_date: string): Promise<InstrumentWithRows[]> {
    return INSTRUMENTS.filter((i) => this.watchlist.has(i.id)).map((i) => ({
      instrument: { symbol: i.symbol, name: i.name, sector: i.sector },
      rows: i.symbol === 'ALPHAENG' ? history('106.00') : history('101.00', 5),
    }));
  }
  async listMarketData(page: number, limit: number, symbol?: string) {
    const all = INSTRUMENTS.filter((i) => !symbol || i.symbol === symbol).flatMap((i) =>
      [1, 2, 3].map((day) => ({
        date: `2026-12-0${day}`,
        symbol: i.symbol,
        name: i.name,
        sector: i.sector,
        open: '100.00',
        high: '105.00',
        low: '99.00',
        close: '104.00',
        volume: '1000',
      })),
    );
    const start = (page - 1) * limit;
    return {
      items: all.slice(start, start + limit),
      page,
      limit,
      total: all.length,
      totalPages: Math.ceil(all.length / limit),
    };
  }
}

const db = new FakeDb();
let server: Server;
let base: string;

beforeAll(async () => {
  server = createApp(db, 'http://localhost:3000').listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('API', () => {
  it('GET /instruments returns sorted instruments', async () => {
    const res = await fetch(`${base}/instruments`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.map((i: InstrumentDto) => i.symbol)).toEqual(['ALPHAENG', 'BETAPHAR']);
  });

  it('GET /watchlist starts empty (200, [])', async () => {
    const res = await fetch(`${base}/watchlist`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it('POST /watchlist: 201 new, 200 already present, normalized symbol', async () => {
    const first = await fetch(`${base}/watchlist`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: ' alphaeng ' }),
    });
    expect(first.status).toBe(201);
    const again = await fetch(`${base}/watchlist`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: 'ALPHAENG' }),
    });
    expect(again.status).toBe(200);
    const list = (await (await fetch(`${base}/watchlist`)).json()) as any;
    expect(list).toHaveLength(1);
  });

  it('POST /watchlist: 404 unknown, 400 invalid body', async () => {
    const unknown = await fetch(`${base}/watchlist`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: 'NOPE' }),
    });
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as any).error.code).toBe('UNKNOWN_SYMBOL');

    for (const body of [{}, { symbol: '' }, { symbol: 42 }]) {
      const res = await fetch(`${base}/watchlist`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });

  it('GET /brief defaults to latest date and returns per-item statuses', async () => {
    await fetch(`${base}/watchlist`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: 'BETAPHAR' }),
    });
    const res = await fetch(`${base}/brief`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.date).toBe('2026-12-17');
    expect(body.items[0].symbol).toBe('ALPHAENG');
    expect(body.items[0].status).toBe('OK');
    expect(body.items[1].status).toBe('NOT_ENOUGH_HISTORY');
  });

  it('GET /brief: 400 invalid date, 404 date absent from dataset', async () => {
    expect((await fetch(`${base}/brief?date=17-12-2026`)).status).toBe(400);
    expect((await fetch(`${base}/brief?date=2026-02-30`)).status).toBe(400);
    const absent = await fetch(`${base}/brief?date=2026-12-25`);
    expect(absent.status).toBe(404);
    expect(((await absent.json()) as any).error.code).toBe('NO_DATA_FOR_DATE');
  });

  it('DELETE /watchlist/:symbol: 200 removed, 404 when absent', async () => {
    const removed = await fetch(`${base}/watchlist/betaphar`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    const again = await fetch(`${base}/watchlist/BETAPHAR`, { method: 'DELETE' });
    expect(again.status).toBe(404);
    expect(((await again.json()) as any).error.code).toBe('NOT_IN_WATCHLIST');
  });

  it('GET /market-data returns paginated rows and validates query params', async () => {
    const page1 = await fetch(`${base}/market-data?page=1&limit=4`);
    expect(page1.status).toBe(200);
    const body1 = (await page1.json()) as any;
    expect(body1.total).toBe(6);
    expect(body1.totalPages).toBe(2);
    expect(body1.items).toHaveLength(4);

    const filtered = await fetch(`${base}/market-data?page=1&limit=10&symbol=betaphar`);
    expect(filtered.status).toBe(200);
    const bodyFiltered = (await filtered.json()) as any;
    expect(bodyFiltered.total).toBe(3);
    expect(bodyFiltered.items.every((r: any) => r.symbol === 'BETAPHAR')).toBe(true);

    expect((await fetch(`${base}/market-data?page=0`)).status).toBe(400);
    expect((await fetch(`${base}/market-data?limit=200`)).status).toBe(400);
  });

  it('database failure returns safe 503 without leaking details', async () => {
    db.failNext = true;
    const res = await fetch(`${base}/instruments`);
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain('secret');
    expect(JSON.parse(text).error.code).toBe('DATABASE_UNAVAILABLE');
  });
});
