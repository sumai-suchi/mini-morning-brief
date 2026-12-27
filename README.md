# Mini Morning Brief

A full-stack application that imports end-of-day stock market data into PostgreSQL, lets a user manage a watchlist, and generates a factual daily brief using deterministic calculations and rule-based flags. Summary sentences are built from calculated facts only—no investment advice or predictions.

## Features

- Idempotent Python CSV importer with row-level validation, skip logging, and a `--dry-run` mode
- Instrument listing, watchlist management (add/remove without duplicates), and a paginated **Market data** table (`20` rows per page, filterable by symbol)
- Daily brief for the latest data date or a chosen date, one card per watchlisted instrument, including `NOT_ENOUGH_HISTORY` and `NO_DATA_FOR_DATE` states
- Day change, 20-day volume ratio, and previous-20-trading-day close high/low
- Critical / Caution / Info flags with text labels (not colour alone)
- Deterministic brief sentences with decimal-safe arithmetic (`decimal.js`, PostgreSQL `NUMERIC`, decimal strings in JSON)
- Responsive Next.js interface with loading, empty, and error states
- Vitest unit and API tests (36 tests) covering calculations, flag boundaries, history, ordering, pagination, and endpoint behaviour

## Tech stack

| Layer | Choice |
|---|---|
| Web | Next.js 15 + React 19 + TypeScript, plain CSS |
| API | Node.js + Express 4 + TypeScript |
| Database | PostgreSQL, Prisma 6 schema + migrations |
| Importer | Python 3.11+ with `psycopg` |
| Tests | Vitest |
| Local orchestration | Docker Compose (Postgres + API + Web + Importer) |

## Repository structure

```text
mini-morning-brief/
├── apps/
│   ├── api/                  # Express API + pure brief engine
│   │   ├── src/
│   │   │   ├── app.ts        # routes, validation, pagination, error shape, CORS
│   │   │   ├── server.ts     # entry point (loads root .env for manual runs)
│   │   │   ├── lib/          # Db interface + Prisma implementation
│   │   │   └── modules/brief/brief-engine.ts   # pure calculations/flags
│   │   └── tests/            # brief-engine + API tests
│   └── web/                  # Next.js frontend
│       ├── app/              # layout, page, global CSS
│       ├── components/       # Dashboard, BriefCard
│       └── lib/              # API client + types
├── importer/
│   ├── import_market_data.py
│   └── requirements.txt
├── prisma/
│   ├── schema.prisma
│   └── migrations/20261224000000_init/migration.sql
├── data/
│   ├── sheet-data.csv        # primary market data CSV
│   ├── sample-stocks.csv     # sample generated dataset
│   └── bad-rows-example.csv  # importer validation fixture
├── scripts/generate_sample_data.py
├── docs/50_STEPS.md
├── docker-compose.yml
├── .env.example
└── README.md
```

## Getting started

### Option A: Docker Compose (recommended)

Prerequisite: Docker Desktop installed and running.

```bash
docker compose up -d --build
```

This starts PostgreSQL (port `5432`), applies Prisma migrations, starts the API (port `4000`), and starts the web app (port `3000`). Once the API is up, import the market data:

```bash
docker compose --profile tools run --rm importer
```

Open <http://localhost:3000>, add instruments on the **Watchlist** tab, view daily summaries on **Morning brief**, or browse all rows on **Market data**. Re-running the importer is safe (idempotent).

To stop everything:

```bash
docker compose down
```

*(Add `-v` to also remove the PostgreSQL data volume.)*

### Option B: Manual setup

Prerequisites: Node.js 20+, Python 3.11+, and a running PostgreSQL instance with a database named `mini_morning_brief`.

```bash
cp .env.example .env
```

Edit `.env` so `DATABASE_URL` matches your PostgreSQL credentials, then run:

```bash
npm install
npx prisma migrate deploy
npx prisma generate
python -m pip install -r importer/requirements.txt
python importer/import_market_data.py --file data/sheet-data.csv
```

Start the API and web app in two terminals:

```bash
npm run dev:api
```

```bash
npm run dev:web
```

Open <http://localhost:3000>. The API listens on <http://localhost:4000> (`GET /health` returns `{"status":"ok"}`).

### Importing a different CSV

Pass `--file` to the importer to load another CSV:

```bash
docker compose --profile tools run --rm importer python importer/import_market_data.py --file data/your-file.csv
```

## Environment variables

Copy `.env.example` to `.env` for local runs; never commit `.env`.

| Variable | Used by | Example |
|---|---|---|
| `DATABASE_URL` | API, Prisma, importer | `postgresql://postgres:postgres@localhost:5432/mini_morning_brief?schema=public` |
| `API_PORT` | API | `4000` |
| `CORS_ORIGIN` | API | `http://localhost:3000` (comma-separated allow-list) |
| `NEXT_PUBLIC_API_URL` | Web (build time) | `http://localhost:4000` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Docker Compose only | local defaults in `.env.example` |

## Data import and bad-row policy

The importer reads the CSV by header name (case-insensitive; `ticker`, `company`, and `company_name` are accepted aliases for `symbol`/`name`). Expected columns: `date,symbol,name,sector,open,high,low,close,volume`.

Validation — a row is skipped and logged with its CSV row number, symbol, and reason when any of these fail; nothing is silently repaired:

- `date` is a real calendar date in `YYYY-MM-DD` format
- `symbol`, `name`, `sector` are non-empty (symbol is trimmed + upper-cased, name/sector are trimmed)
- `open/high/low/close` are finite positive numbers with `low <= open <= high` and `low <= close <= high`
- `volume` is a non-negative integer (decimals and negatives are rejected)

Duplicate policy:

- Identical duplicate symbol/date rows are counted (`duplicate identical`) and ignored.
- Conflicting symbol/date rows (same key, different OHLCV) are skipped and logged (`conflicting skipped`); the first valid row for a key is kept. The same rule applies against rows already in the database.
- Database uniqueness on `(instrument_id, date)` plus value comparison makes re-runs idempotent: unchanged rows count as `already present`.
- Exit code is non-zero if the file is missing/unreadable, required headers are absent, `DATABASE_URL` is unset, or the database import fails. Skipped invalid rows alone do not fail the import.
- `--dry-run` validates and prints the summary without connecting to a database.

Sample dry-run output:

```text
$ python importer/import_market_data.py --file data/sheet-data.csv --dry-run
Import summary (dry run - nothing written)
  rows read:            445
  inserted:             441 (would insert)
  already present:      0
  skipped invalid:      3
  duplicate identical:  1
  conflicting skipped:  0

$ python importer/import_market_data.py --file data/bad-rows-example.csv --dry-run
  rows read:            14
  inserted:             2 (would insert)
  already present:      0
  skipped invalid:      10
  duplicate identical:  1
  conflicting skipped:  1
```

## Brief calculation rules

For brief date `D` and instrument `S` (all windows use instrument-specific trading rows, never calendar days, and never use data after `D`):

- `current` = row for `S` on `D`; `previous` = most recent row before `D`; `history20` = 20 most recent rows strictly before `D`.
- `dayChangePct = ((current.close - previous.close) / previous.close) * 100`
- `averageVolume20 = sum(history20.volume) / 20`; `volumeRatio = current.volume / averageVolume20`
- `high20 = max(history20.close)`; `low20 = min(history20.close)`
- At least 21 rows on/before `D` (current + 20 prior) are required; otherwise the item is `NOT_ENOUGH_HISTORY` with no flags. No current-date row produces `NO_DATA_FOR_DATE`.
- Thresholds compare exact unrounded decimal values; displayed facts are rounded to 2 decimal places.

| Flag | Level | Rule |
|---|---|---|
| Large move | Critical | `abs(dayChangePct) >= 5` |
| Notable move | Caution | `2 <= abs(dayChangePct) < 5` |
| Volume spike | Caution | `volumeRatio >= 2.0` |
| New 20-day high | Info | `current.close > high20` |
| New 20-day low | Info | `current.close < low20` |

Multiple flags can coexist. Ordering: highest flag level (Critical > Caution > Info > none), then `abs(dayChangePct)` descending, then symbol ascending; non-OK items follow OK items, ordered by symbol.

**Zero-volume policy:** if the 20-day average volume is zero, `volumeRatio` is `null`, no Volume spike flag is raised, the UI shows `—`, and the sentence states that no volume ratio is shown.

Sentence template:
`{SYMBOL} closed at ₹{CLOSE}, {up|down|unchanged} {ABS_PERCENT}%, on {RATIO} times its 20-day average volume.`

## API contract

All errors use `{ "error": { "code": "...", "message": "..." } }`. Database failures return `503 DATABASE_UNAVAILABLE` without exposing credentials or stack traces. CORS is restricted to `CORS_ORIGIN`.

| Method | Path | Behaviour |
|---|---|---|
| GET | `/health` | `{ "status": "ok" }` |
| GET | `/instruments` | `200` array of `{symbol,name,sector}`, sorted by symbol |
| GET | `/watchlist` | `200` array (empty array when empty), sorted by symbol |
| POST | `/watchlist` | Body `{"symbol":"ALPHAENG"}` (trimmed/upper-cased). `201` when added, `200` when already present, `404 UNKNOWN_SYMBOL`, `400 INVALID_SYMBOL` |
| DELETE | `/watchlist/:symbol` | `200 {"removed":true,"symbol":"..."}`; `404 NOT_IN_WATCHLIST` when absent |
| GET | `/market-data?page=1&limit=20&symbol=` | `200` paginated `{items, page, limit, total, totalPages}`, sorted by date desc, symbol asc. `400 INVALID_PAGINATION` / `400 INVALID_SYMBOL` |
| GET | `/brief?date=YYYY-MM-DD` | `date` optional (defaults to latest market-data date). `400 INVALID_DATE`; `404 NO_DATA_FOR_DATE` when absent. Returns `{date, items[]}` |

Brief item shape:

```json
{
  "symbol": "ALPHAENG",
  "name": "Alpha Engineering Ltd",
  "sector": "Capital Goods",
  "status": "OK",
  "facts": {
    "close": "1412.71",
    "dayChangePct": "3.20",
    "volumeRatio": "2.60",
    "high20": "1450.00",
    "low20": "1320.00"
  },
  "flags": [
    { "code": "NOTABLE_MOVE", "label": "Notable move", "level": "CAUTION" },
    { "code": "VOLUME_SPIKE", "label": "Volume spike", "level": "CAUTION" }
  ],
  "sentence": "ALPHAENG closed at ₹1,412.71, up 3.20%, on 2.6 times its 20-day average volume."
}
```

Non-OK items have `status` of `NOT_ENOUGH_HISTORY` or `NO_DATA_FOR_DATE`, `flags: []`, and omit `facts` and `sentence`.

## Tests

```bash
npm test
```

36 Vitest tests cover the brief engine and API endpoints:
- **27 brief-engine tests:** day-change and volume-ratio formulas, 2% / 5% / 2.0× boundaries, new 20-day high/low equality, multiple flags, 20-vs-21-row history, `NO_DATA_FOR_DATE`, zero-volume guard, ordering and tie-breaks, and sentence wording.
- **9 API tests:** status codes, symbol normalization, error codes, `GET /market-data` pagination and validation, and safe `503` handling.

## Deployment

1. Provision PostgreSQL (e.g. Neon or Supabase) and set `DATABASE_URL` on your API host.
2. Deploy `apps/api` to a Node host (e.g. Render or Railway):
   - Build: `npm install && npx prisma generate && npm run build --workspace=@mmb/api`
   - Start: `npx prisma migrate deploy && node apps/api/dist/server.js`
   - Set `CORS_ORIGIN` to your frontend origin.
3. Run the importer against the hosted database.
4. Deploy `apps/web` to Vercel with `NEXT_PUBLIC_API_URL` set to the API URL.

## Design decisions

- **Pure brief engine:** calculations, flags, and ordering live in one database-independent module (`apps/api/src/modules/brief/brief-engine.ts`), unit-tested with in-memory fixtures; routes only fetch rows and shape JSON.
- **Decimal safety:** prices are stored as PostgreSQL `NUMERIC(18,4)`, arithmetic uses `decimal.js`, and facts are returned as decimal strings. Flag thresholds compare exact unrounded values.
- **Importer policy:** invalid rows are skipped and logged, identical duplicates ignored, and conflicting duplicates quarantined—never silently repaired. The first valid row for a symbol/date wins.
- **Per-item availability:** a watchlisted instrument missing the brief date returns `NO_DATA_FOR_DATE` so the UI can explain the missing card; a date absent from the whole dataset returns `404`.
- **Plain CSS instead of Tailwind:** keeps the frontend dependency-light and responsive with a single stylesheet. Flag meaning is always carried by text labels, not colour alone.
- **API data boundary:** routes depend on a small `Db` interface with a Prisma implementation, allowing endpoint behaviour to be tested without a live database.

## Known limitations

- Single-user only: no authentication, accounts, or multiple watchlists.
- No live market feed, charting, alerts, or brief caching.
- Brief queries load all rows on/before the date per watchlisted instrument; a windowed 21-row query would be needed at larger scale.

## What I would improve with more time

- Integration tests against a real PostgreSQL instance (Testcontainers) for importer idempotency and migrations.
- CI workflow running tests, typechecks, and builds on every push.
- Import audit table recording each run's summary and skipped rows.
- Windowed brief query (latest 21 rows per instrument) and brief caching.
- Structured logging and health checks with database readiness.
