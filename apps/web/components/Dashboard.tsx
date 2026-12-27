'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiClientError } from '../lib/api';
import type { BriefResponse, Instrument, PaginatedMarketData } from '../lib/types';
import BriefCard from './BriefCard';

type Tab = 'brief' | 'watchlist' | 'data';

const MARKET_DATA_PAGE_SIZE = 20;

function formatDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  return parsed.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export default function Dashboard() {
  const [tab, setTab] = useState<Tab>('brief');
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [watchlist, setWatchlist] = useState<Instrument[]>([]);
  const [brief, setBrief] = useState<BriefResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [briefLoading, setBriefLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingSymbol, setPendingSymbol] = useState<string | null>(null);
  const [marketData, setMarketData] = useState<PaginatedMarketData | null>(null);
  const [marketDataPage, setMarketDataPage] = useState(1);
  const [marketDataSymbol, setMarketDataSymbol] = useState('');
  const [marketDataLoading, setMarketDataLoading] = useState(false);
  const [marketDataError, setMarketDataError] = useState<string | null>(null);

  const loadBrief = useCallback(async (date?: string) => {
    setBriefLoading(true);
    setBriefError(null);
    try {
      setBrief(await api.brief(date || undefined));
    } catch (error) {
      setBrief(null);
      setBriefError(
        error instanceof ApiClientError && error.code === 'NO_DATA_FOR_DATE'
          ? 'No market data exists for the selected date. Pick a trading day from the imported data.'
          : errorMessage(error),
      );
    } finally {
      setBriefLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [instrumentList, watchlistList] = await Promise.all([
        api.instruments(),
        api.watchlist(),
      ]);
      setInstruments(instrumentList);
      setWatchlist(watchlistList);
      await loadBrief(selectedDate || undefined);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
    // selectedDate is read once on first load / explicit retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadBrief]);

  const loadMarketData = useCallback(async (page: number, symbol: string) => {
    setMarketDataLoading(true);
    setMarketDataError(null);
    try {
      setMarketData(await api.marketData(page, MARKET_DATA_PAGE_SIZE, symbol || undefined));
    } catch (error) {
      setMarketData(null);
      setMarketDataError(errorMessage(error));
    } finally {
      setMarketDataLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'data') {
      void loadMarketData(marketDataPage, marketDataSymbol);
    }
  }, [tab, marketDataPage, marketDataSymbol, loadMarketData]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const watchlistedSymbols = new Set(watchlist.map((item) => item.symbol));

  async function toggleWatchlist(instrument: Instrument) {
    const isWatchlisted = watchlistedSymbols.has(instrument.symbol);
    setPendingSymbol(instrument.symbol);
    setNotice(null);
    try {
      if (isWatchlisted) {
        await api.removeFromWatchlist(instrument.symbol);
        setWatchlist((current) => current.filter((i) => i.symbol !== instrument.symbol));
        setNotice(`${instrument.symbol} removed from your watchlist.`);
      } else {
        await api.addToWatchlist(instrument.symbol);
        setWatchlist((current) =>
          current.some((i) => i.symbol === instrument.symbol)
            ? current
            : [...current, instrument].sort((a, b) => a.symbol.localeCompare(b.symbol)),
        );
        setNotice(`${instrument.symbol} added to your watchlist.`);
      }
      await loadBrief(selectedDate || undefined);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setPendingSymbol(null);
    }
  }

  async function onDateChange(value: string) {
    setSelectedDate(value);
    await loadBrief(value || undefined);
  }

  if (loading) {
    return <p className="state-box" role="status">Loading your morning brief…</p>;
  }
  if (loadError) {
    return (
      <div className="state-box error-box" role="alert">
        <p>{loadError}</p>
        <button type="button" className="button" onClick={() => void loadAll()}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <>
      <nav className="tabs" aria-label="Sections">
        <button
          type="button"
          className={tab === 'brief' ? 'tab tab-active' : 'tab'}
          onClick={() => setTab('brief')}
        >
          Morning brief
        </button>
        <button
          type="button"
          className={tab === 'watchlist' ? 'tab tab-active' : 'tab'}
          onClick={() => setTab('watchlist')}
        >
          Watchlist ({watchlist.length})
        </button>
        <button
          type="button"
          className={tab === 'data' ? 'tab tab-active' : 'tab'}
          onClick={() => setTab('data')}
        >
          Market data
        </button>
      </nav>

      {notice && (
        <p className="notice" role="status" aria-live="polite">
          {notice}
        </p>
      )}

      {tab === 'watchlist' && (
        <section aria-label="Watchlist management">
          <h2>Instruments</h2>
          <p className="muted">Add instruments to your watchlist to see them in the brief.</p>
          {instruments.length === 0 ? (
            <p className="state-box">
              No instruments yet. Import the market-data CSV first, then refresh this page.
            </p>
          ) : (
            <ul className="instrument-list">
              {instruments.map((instrument) => {
                const isWatchlisted = watchlistedSymbols.has(instrument.symbol);
                return (
                  <li key={instrument.symbol} className="instrument-row">
                    <div>
                      <strong>{instrument.symbol}</strong>
                      <span className="muted">
                        {' '}
                        · {instrument.name} · {instrument.sector}
                      </span>
                      {isWatchlisted && <span className="badge">In watchlist</span>}
                    </div>
                    <button
                      type="button"
                      className={isWatchlisted ? 'button button-secondary' : 'button'}
                      disabled={pendingSymbol === instrument.symbol}
                      onClick={() => void toggleWatchlist(instrument)}
                    >
                      {pendingSymbol === instrument.symbol
                        ? 'Working…'
                        : isWatchlisted
                          ? 'Remove'
                          : 'Add'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {tab === 'brief' && (
        <section aria-label="Daily brief">
          <div className="brief-toolbar">
            <div>
              <h2>Daily brief</h2>
              {brief && <p className="muted">Data as of {formatDate(brief.date)}</p>}
            </div>
            <div className="date-controls">
              <label htmlFor="brief-date">Brief date</label>
              <input
                id="brief-date"
                type="date"
                value={selectedDate}
                onChange={(event) => void onDateChange(event.target.value)}
              />
              {selectedDate && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void onDateChange('')}
                >
                  Latest date
                </button>
              )}
            </div>
          </div>

          {briefLoading && <p className="state-box" role="status">Loading brief…</p>}
          {!briefLoading && briefError && (
            <div className="state-box error-box" role="alert">
              <p>{briefError}</p>
              <button
                type="button"
                className="button"
                onClick={() => void loadBrief(selectedDate || undefined)}
              >
                Retry
              </button>
            </div>
          )}
          {!briefLoading && !briefError && brief && brief.items.length === 0 && (
            <div className="state-box">
              <p>Your watchlist is empty, so there is nothing to brief yet.</p>
              <button type="button" className="button" onClick={() => setTab('watchlist')}>
                Add instruments
              </button>
            </div>
          )}
          {!briefLoading && !briefError && brief && brief.items.length > 0 && (
            <div className="card-grid">
              {brief.items.map((item) => (
                <BriefCard key={item.symbol} item={item} />
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'data' && (
        <section aria-label="Imported market data">
          <div className="brief-toolbar">
            <div>
              <h2>Market data</h2>
              {marketData && (
                <p className="muted">
                  Showing {marketData.total === 0 ? 0 : (marketData.page - 1) * marketData.limit + 1}–
                  {Math.min(marketData.page * marketData.limit, marketData.total)} of {marketData.total}{' '}
                  rows
                </p>
              )}
            </div>
            <div className="date-controls">
              <label htmlFor="market-symbol">Symbol</label>
              <select
                id="market-symbol"
                className="select"
                value={marketDataSymbol}
                onChange={(event) => {
                  setMarketDataSymbol(event.target.value);
                  setMarketDataPage(1);
                }}
              >
                <option value="">All symbols</option>
                {instruments.map((inst) => (
                  <option key={inst.symbol} value={inst.symbol}>
                    {inst.symbol}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {marketDataLoading && <p className="state-box" role="status">Loading market data…</p>}
          {!marketDataLoading && marketDataError && (
            <div className="state-box error-box" role="alert">
              <p>{marketDataError}</p>
              <button
                type="button"
                className="button"
                onClick={() => void loadMarketData(marketDataPage, marketDataSymbol)}
              >
                Retry
              </button>
            </div>
          )}
          {!marketDataLoading && !marketDataError && marketData && marketData.items.length === 0 && (
            <p className="state-box">No market data rows found.</p>
          )}
          {!marketDataLoading && !marketDataError && marketData && marketData.items.length > 0 && (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Symbol</th>
                      <th>Name</th>
                      <th>Sector</th>
                      <th className="num">Open</th>
                      <th className="num">High</th>
                      <th className="num">Low</th>
                      <th className="num">Close</th>
                      <th className="num">Volume</th>
                    </tr>
                  </thead>
                  <tbody>
                    {marketData.items.map((row) => (
                      <tr key={`${row.symbol}-${row.date}`}>
                        <td>{row.date}</td>
                        <td><strong>{row.symbol}</strong></td>
                        <td>{row.name}</td>
                        <td>{row.sector}</td>
                        <td className="num">{Number(row.open).toFixed(2)}</td>
                        <td className="num">{Number(row.high).toFixed(2)}</td>
                        <td className="num">{Number(row.low).toFixed(2)}</td>
                        <td className="num">{Number(row.close).toFixed(2)}</td>
                        <td className="num">{Number(row.volume).toLocaleString('en-IN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="pagination-bar">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={marketData.page <= 1}
                  onClick={() => setMarketDataPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <span className="muted">
                  Page {marketData.page} of {Math.max(1, marketData.totalPages)}
                </span>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={marketData.page >= marketData.totalPages}
                  onClick={() => setMarketDataPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
