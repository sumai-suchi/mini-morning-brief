import cors from 'cors';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import type { Db } from './lib/db';
import { buildBrief } from './modules/brief/brief-engine';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

function sendError(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** Wrap async routes: ApiError -> its status/code; anything else -> safe 503. */
function wrap(handler: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch((error: unknown) => {
      if (error instanceof ApiError) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      // Log server-side only; never leak stack traces or DB details to clients.
      console.error('Unhandled API error:', error);
      sendError(res, 503, 'DATABASE_UNAVAILABLE', 'The service is temporarily unavailable.');
      void next;
    });
  };
}

export function normalizeSymbol(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const symbol = value.trim().toUpperCase();
  if (!symbol || symbol.length > 32 || !/^[A-Z0-9._&-]+$/.test(symbol)) return null;
  return symbol;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function createApp(db: Db, corsOrigin: string): express.Express {
  const app = express();
  const allowedOrigins = corsOrigin.split(',').map((origin) => origin.trim()).filter(Boolean);
  app.use(
    cors({
      origin(origin, callback) {
        // Non-browser clients send no Origin; browsers must match the allow-list.
        if (!origin || allowedOrigins.includes(origin)) callback(null, true);
        else callback(new ApiError(403, 'CORS_FORBIDDEN', 'Origin is not allowed.'));
      },
    }),
  );
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get(
    '/instruments',
    wrap(async (_req, res) => {
      res.json(await db.listInstruments());
    }),
  );

  app.get(
    '/watchlist',
    wrap(async (_req, res) => {
      res.json(await db.listWatchlist());
    }),
  );

  app.post(
    '/watchlist',
    wrap(async (req, res) => {
      const symbol = normalizeSymbol((req.body as { symbol?: unknown } | undefined)?.symbol);
      if (!symbol) {
        throw new ApiError(400, 'INVALID_SYMBOL', 'Body must be { "symbol": "<non-empty string>" }.');
      }
      const instrument = await db.findInstrument(symbol);
      if (!instrument) {
        throw new ApiError(404, 'UNKNOWN_SYMBOL', `Instrument '${symbol}' was not found.`);
      }
      const result = await db.addToWatchlist(instrument.id);
      res.status(result === 'created' ? 201 : 200).json({
        symbol: instrument.symbol,
        name: instrument.name,
        sector: instrument.sector,
      });
    }),
  );

  app.delete(
    '/watchlist/:symbol',
    wrap(async (req, res) => {
      const symbol = normalizeSymbol(req.params.symbol);
      if (!symbol) throw new ApiError(400, 'INVALID_SYMBOL', 'Symbol is invalid.');
      const removed = await db.removeFromWatchlist(symbol);
      if (!removed) {
        throw new ApiError(404, 'NOT_IN_WATCHLIST', `'${symbol}' is not in the watchlist.`);
      }
      res.json({ removed: true, symbol });
    }),
  );

  app.get(
    '/market-data',
    wrap(async (req, res) => {
      const rawPage = req.query.page ?? '1';
      const rawLimit = req.query.limit ?? '20';
      const page = typeof rawPage === 'string' && /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;
      const limit = typeof rawLimit === 'string' && /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN;
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new ApiError(
          400,
          'INVALID_PAGINATION',
          'Query parameters page (>= 1) and limit (1..100) must be positive integers.',
        );
      }
      let symbol: string | undefined;
      if (req.query.symbol !== undefined && req.query.symbol !== '') {
        const normalized = normalizeSymbol(req.query.symbol);
        if (!normalized) {
          throw new ApiError(400, 'INVALID_SYMBOL', 'Query parameter symbol is invalid.');
        }
        symbol = normalized;
      }
      res.json(await db.listMarketData(page, limit, symbol));
    }),
  );

  app.get(
    '/brief',
    wrap(async (req, res) => {
      const rawDate = req.query.date;
      let date: string;
      if (rawDate === undefined) {
        const latest = await db.latestMarketDate();
        if (!latest) {
          throw new ApiError(404, 'NO_DATA_FOR_DATE', 'No market data has been imported yet.');
        }
        date = latest;
      } else {
        if (typeof rawDate !== 'string' || !isValidIsoDate(rawDate)) {
          throw new ApiError(400, 'INVALID_DATE', 'Query parameter date must be a valid YYYY-MM-DD date.');
        }
        date = rawDate;
        if (!(await db.marketDateExists(date))) {
          throw new ApiError(404, 'NO_DATA_FOR_DATE', `No market data exists for ${date}.`);
        }
      }
      const inputs = await db.watchlistWithRows(date);
      res.json({ date, items: buildBrief(inputs, date) });
    }),
  );

  app.use((_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Route not found.');
  });

  // Malformed JSON bodies and CORS rejections land here.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ApiError) {
      sendError(res, error.status, error.code, error.message);
    } else if (error instanceof SyntaxError) {
      sendError(res, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    } else {
      console.error('Unhandled API error:', error);
      sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong.');
    }
  });

  return app;
}
