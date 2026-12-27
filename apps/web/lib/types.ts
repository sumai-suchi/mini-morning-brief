export interface Instrument {
  symbol: string;
  name: string;
  sector: string;
}

export type FlagLevel = 'CRITICAL' | 'CAUTION' | 'INFO';

export interface BriefFlag {
  code: string;
  label: string;
  level: FlagLevel;
}

export interface BriefFacts {
  close: string;
  dayChangePct: string;
  volumeRatio: string | null;
  high20: string;
  low20: string;
}

export interface BriefItem {
  symbol: string;
  name: string;
  sector: string;
  status: 'OK' | 'NOT_ENOUGH_HISTORY' | 'NO_DATA_FOR_DATE';
  facts?: BriefFacts;
  flags: BriefFlag[];
  sentence?: string;
}

export interface BriefResponse {
  date: string;
  items: BriefItem[];
}

export interface MarketDataRow {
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
  items: MarketDataRow[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
