import type { InstrumentWithRows } from '../modules/brief/brief-engine';

export interface InstrumentDto {
  symbol: string;
  name: string;
  sector: string;
}

export interface MarketDataRowDto {
  date: string;
  symbol: string;
  name: string;
  sector: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

export interface PaginatedMarketData {
  items: MarketDataRowDto[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * Data-access boundary. Routes depend on this interface (not Prisma
 * directly) so API behaviour can be unit-tested with an in-memory fake.
 */
export interface Db {
  listInstruments(): Promise<InstrumentDto[]>;
  listWatchlist(): Promise<InstrumentDto[]>;
  findInstrument(symbol: string): Promise<(InstrumentDto & { id: number }) | null>;
  /** Returns 'created' for a new entry, 'exists' if already watchlisted. */
  addToWatchlist(instrumentId: number): Promise<'created' | 'exists'>;
  /** Returns false when the symbol was not in the watchlist. */
  removeFromWatchlist(symbol: string): Promise<boolean>;
  latestMarketDate(): Promise<string | null>;
  marketDateExists(date: string): Promise<boolean>;
  /** Watchlisted instruments with their market rows on/before `date`. */
  watchlistWithRows(date: string): Promise<InstrumentWithRows[]>;
  listMarketData(page: number, limit: number, symbol?: string): Promise<PaginatedMarketData>;
}
