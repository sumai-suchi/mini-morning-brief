# Mini Morning Brief

A small full-stack application that imports fictional end-of-day stock data into
PostgreSQL, lets a single user manage a watchlist, and generates a factual daily
brief using deterministic calculations and rule-based flags. Sentences are built
from a code template using calculated facts only — the app gives no investment
advice and makes no predictions.

> **Important — sample data:** no assignment CSV was supplied with this build, so
> `data/sample-stocks.csv` is a **clearly fictional, deterministically generated
> placeholder** (8 instruments × 65 weekday rows, 18 Sep – 17 Dec 2026, produced
> by `scripts/generate_sample_data.py`). **Before submission, replace
> `data/sample-stocks.csv` with the supplied assignment CSV and re-run the
> importer** (commands below). Do not present the placeholder numbers as the
> assignment dataset.

## Features

- Idempotent Python CSV importer with full validation, skip logging, and a
  `--dry-run` mode that needs no database
- Instrument listing and watchlist management (add/remove, no duplicates)
- Daily brief for the latest data date or a chosen date, one card per
  watchlisted instrument, including `NOT_ENOUGH_HISTORY` / `NO_DATA_FOR_DATE`
  states
- Day change, volume ratio, and previous-20-trading-day close high/low
- Critical / Caution / Info flags with text labels (not colour alone)
- Deterministic brief sentences; decimal-safe arithmetic (`decimal.js`,
  PostgreSQL `NUMERIC`, facts returned as decimal strings)
- Responsive Next.js interface with loading, empty, and error states
- Vitest unit/API tests (35 tests) for calculations, flag boundaries, history,
  ordering, and endpoint behaviour

## Tech stack

| Layer | Choice |
|---|---|
| Web | Next.js 15 + React 19 + TypeScript, plain CSS (see Design decisions) |
| API | Node.js + Express 4 + TypeScript |
| Database | PostgreSQL, Prisma 6 schema + migration |
| Importer | Python 3.11+ with `psycopg` |
| Tests | Vitest |
| Local orchestration | Docker Compose (Postgres + API + web + importer job) |
| Deployment (not done yet) | Vercel (web) + hosted Node service (API) + Neon/Supabase (Postgres) |

## Repository structure

```text
mini-morning-brief/
├── apps/
│   ├── api/                  # Express API + pure brief engine
│   │   ├── src/
│   │   │   ├── app.ts        # routes, validation, error shape, CORS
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
│   ├── sample-stocks.csv     # FICTIONAL placeholder — replace before submission
│   └── bad-rows-example.csv  # importer rejection fixture
├── scripts/generate_sample_data.py
├── docs/50_STEPS.md          # the project broken into exactly 50 steps
├── docker-compose.yml
├── .env.example
└── README.md
```

## Run it on Windows (F: drive)

Extract the ZIP so the project folder is `F:\mini-morning-brief` (the ZIP
contains a top-level `mini-morning-brief` folder — extract it directly onto
`F:\`, not inside another folder of the same name).

### Option A: Docker Compose (recommended)

Prerequisite: Docker Desktop installed and running.

```bat
cd /d F:\mini-morning-brief
docker compose up --build
```

This starts PostgreSQL (port 5432), applies Prisma migrations, starts the API
(port 4000), and starts the web app (port 3000). Then, in a second terminal,
import the data once:

```bat
cd /d F:\mini-morning-brief
docker compose --profile tools run --rm importer
```

Open <http://localhost:3000>, add instruments on the Watchlist tab, then open
the Morning brief tab. Re-running the importer is safe (idempotent).
Stop everything with `Ctrl+C`, then `docker compose down` (add `-v` to also
delete the database volume).

### Option B: Manual setup

Prerequisites: Node.js 20+, Python 3.11+, and a running PostgreSQL with a
database named `mini_morning_brief`.

```bat
cd /d F:\mini-morning-brief
copy .env.example .env
```

Edit `.env` so `DATABASE_URL` matches your PostgreSQL user/password, then:

```bat
npm install
npx prisma migrate deploy
npx prisma generate
python -m pip install -r importer\requirements.txt
python importer\import_market_data.py --file data\sample-stocks.csv
```

Start the API and web app in two terminals:

```bat
cd /d F:\mini-morning-brief
npm run dev:api
```

```bat
cd /d F:\mini-morning-brief
npm run dev:web
```

Open <http://localhost:3000>. The API listens on <http://localhost:4000>
(`GET /health` returns `{"status":"ok"}`).

### Replacing the sample CSV with the assignment CSV

1. Overwrite `data\sample-stocks.csv` with the supplied CSV (keep the same
   filename, or pass your filename with `--file`).
2. If the placeholder data was already imported, reset the database first so
   fictional rows do not mix with real ones — Docker: `docker compose down -v`
   then `docker compose up --build`; manual: drop and recreate the
   `mini_morning_brief` database, then `npx prisma migrate deploy`.
3. Re-run the importer and record its summary counts in this README.

## Environment variables

Copy `.env.example` to `.env` for manual runs; never commit `.env`.

| Variable | Used by | Example |
|---|---|---|
| `DATABASE_URL` | API, Prisma, importer | `postgresql://postgres:postgres@localhost:5432/mini_morning_brief?schema=public` |
| `API_PORT` | API | `4000` |
| `CORS_ORIGIN` | API | `http://localhost:3000` (comma-separated allow-list) |
| `NEXT_PUBLIC_API_URL` | Web (build time) | `http://localhost:4000` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Docker Compose only | local defaults in `.env.example` |

## Data import and bad-row policy

The importer reads the CSV by header name (case-insensitive; `ticker`,
`company`, and `company_name` are accepted aliases for `symbol`/`name`).
Expected columns: `date,symbol,name,sector,open,high,low,close,volume`.

Validation — a row is skipped and logged with its CSV row number, symbol, and
reason when any of these fail; nothing is silently repaired:

- `date` is a real calendar date in `YYYY-MM-DD` format
- `symbol`, `name`, `sector` are non-empty (symbol is trimmed + upper-cased,
  name/sector are trimmed)
- `open/high/low/close` are finite positive numbers with
  `low <= open <= high`, `low <= close <= high` (hence `low <= high`)
- `volume` is a non-negative integer (decimals and negatives are rejected)

Duplicate policy:

- Identical duplicate symbol/date rows are counted (`duplicate identical`) and
  ignored.
- Conflicting symbol/date rows (same key, different OHLCV) are skipped and
  logged (`conflicting skipped`); the first valid row for a key is kept and no
  later conflicting value is ever chosen. The same rule applies against rows
  already in the database.
- Database uniqueness on `(instrument_id, date)` plus value comparison makes
  re-runs idempotent: unchanged rows count as `already present`.
- Exit code is non-zero if the file is missing/unreadable, required headers are
  absent, `DATABASE_URL` is unset, or the database import fails. Skipped
  invalid rows alone do not fail the import.
- `--dry-run` validates and prints the same summary without a database
  (`inserted` = rows that would be inserted into an empty database).

Observed dry-run counts in this build (placeholder data, verified locally):

```text
$ python importer/import_market_data.py --file data/sample-stocks.csv --dry-run
Import summary (dry run - nothing written)
  rows read:            520
  inserted:             520 (would insert)
  already present:      0
  skipped invalid:      0
  duplicate identical:  0
  conflicting skipped:  0

$ python importer/import_market_data.py --file data/bad-rows-example.csv --dry-run
  rows read:            14
  inserted:             2 (would insert)
  already present:      0
  skipped invalid:      10
  duplicate identical:  1
  conflicting skipped:  1
```

(Each skipped row in the second run is logged with row number and reason —
bad date, zero price, open/close outside [low, high], negative and
non-integer volume, empty symbol/name/sector, non-numeric price, one identical
duplicate, one conflicting duplicate.)

**After importing the real assignment CSV, replace this section's counts with
the actual import summary (first run and idempotent second run).**

## Brief calculation rules

For brief date `D` and instrument `S` (all windows are instrument-specific
trading rows, never calendar days, and never use data after `D`):

- `current` = row for S on D; `previous` = most recent row before D;
  `history20` = 20 most recent rows strictly before D.
- `dayChangePct = ((current.close - previous.close) / previous.close) * 100`
- `averageVolume20 = sum(history20.volume) / 20`;
  `volumeRatio = current.volume / averageVolume20`
- `high20 = max(history20.close)`; `low20 = min(history20.close)`
- At least 21 rows on/before D (current + 20 prior) are required, otherwise
  the item is `NOT_ENOUGH_HISTORY` with no flags. No current-date row means
  per-item `NO_DATA_FOR_DATE`.
- Thresholds compare exact unrounded decimal values; displayed facts are
  rounded to 2 decimal places.

| Flag | Level | Rule |
|---|---|---|
| Large move | Critical | `abs(dayChangePct) >= 5` |
| Notable move | Caution | `2 <= abs(dayChangePct) < 5` |
| Volume spike | Caution | `volumeRatio >= 2.0` |
| New 20-day high | Info | `current.close > high20` |
| New 20-day low | Info | `current.close < low20` |

Multiple flags can coexist. Ordering: highest flag level
(Critical > Caution > Info > none), then `abs(dayChangePct)` descending, then
symbol ascending; non-OK items follow OK items, ordered by symbol.

**Zero-volume policy:** if the 20-day average volume is zero, the ratio is
undefined, so `volumeRatio` is `null`, no Volume spike flag is raised, the UI
shows `—`, and the sentence states that no volume ratio is shown. This is
covered by a unit test.

Sentence template (deterministic, facts only):
`{SYMBOL} closed at ₹{CLOSE}, {up|down|unchanged} {ABS_PERCENT}%, on {RATIO} times its 20-day average volume.`

## API contract

All errors use `{ "error": { "code": "...", "message": "..." } }`. Database
failures return a safe `503 DATABASE_UNAVAILABLE` with no stack trace or
credentials. CORS is restricted to `CORS_ORIGIN`.

| Method | Path | Behaviour |
|---|---|---|
| GET | `/health` | `{ "status": "ok" }` |
| GET | `/instruments` | `200` array of `{symbol,name,sector}`, sorted by symbol |
| GET | `/watchlist` | `200` array (empty array when empty), sorted by symbol |
| POST | `/watchlist` | Body `{"symbol":"ALPHAENG"}` (trimmed/upper-cased). `201` when added, `200` when already present, `404 UNKNOWN_SYMBOL`, `400 INVALID_SYMBOL` |
| DELETE | `/watchlist/:symbol` | `200 {"removed":true,"symbol":"..."}`; `404 NOT_IN_WATCHLIST` when absent |
| GET | `/brief?date=YYYY-MM-DD` | `date` optional (defaults to latest market-data date). `400 INVALID_DATE`; `404 NO_DATA_FOR_DATE` when the date is absent from the whole dataset (or no data imported). Returns `{date, items[]}` |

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

(Illustrative values only.) Non-OK items have `status` of
`NOT_ENOUGH_HISTORY` or `NO_DATA_FOR_DATE`, `flags: []`, and no `facts`/
`sentence`. `facts.volumeRatio` is `null` only in the zero-average-volume
case described above.

## Tests

```bat
npm test
```

35 Vitest tests pass in this build: 27 brief-engine tests (day-change/volume
formulas, 2%/5%/2.0× boundaries including exact-threshold and
just-below cases, new high/low equality, multiple flags, 20-vs-21-row
history, `NO_DATA_FOR_DATE`, zero-volume guard, ordering and tie-breaks,
sentence wording) and 8 API tests against an in-memory fake DB (status codes,
normalization, error codes, safe 503). Also verified locally: Prisma schema
validation + client generation, API TypeScript build, Next.js production
build, Python byte-compilation, importer dry-runs above, and Compose YAML
syntax.

**Not verified in the build environment** (no Docker/PostgreSQL was available
there): `docker compose up`, migration against a live database, importer
writes to PostgreSQL, and the deployed URLs. Run the Docker path once on your
machine and confirm the import summary and brief before submission.

## Deployment (still to do)

Deployment has **not** been done in this build. Remaining steps:

1. Provision hosted PostgreSQL (Neon/Supabase) and set its `DATABASE_URL` on
   the API host.
2. Deploy `apps/api` to a Node host (Render/Railway): build
   `npm install && npx prisma generate && npm run build --workspace=@mmb/api`,
   start `npx prisma migrate deploy && node apps/api/dist/server.js`, set
   `CORS_ORIGIN` to the Vercel origin.
3. Import the assignment CSV into the hosted database with the importer.
4. Deploy `apps/web` to Vercel with `NEXT_PUBLIC_API_URL` set to the API URL.
5. Verify the live workflow end-to-end and fill in the URLs below.

**Live demo:** [Add Vercel URL]
**API URL:** [Add API URL]
**Repository:** [Add private repository URL]

## Design decisions

- **Pure brief engine:** calculations/flags/ordering live in one
  database-independent module (`apps/api/src/modules/brief/brief-engine.ts`),
  unit-tested with in-memory fixtures; routes only fetch rows and shape JSON.
- **Decimal safety:** prices are PostgreSQL `NUMERIC(18,4)`, arithmetic uses
  `decimal.js`, and facts are decimal strings in JSON. Flag thresholds use
  exact unrounded values.
- **Importer policy:** invalid rows are skipped + logged, identical duplicates
  ignored, conflicting duplicates quarantined — never silently repaired or
  arbitrarily chosen. First valid row for a symbol/date wins.
- **Per-item availability:** a watchlisted instrument missing the brief date
  returns `NO_DATA_FOR_DATE` (rather than being omitted) so the UI can explain
  the missing card; a date absent from the whole dataset is a `404`.
- **Plain CSS instead of Tailwind:** the UI is two screens; a single
  hand-written stylesheet keeps the build dependency-light and fully
  responsive. Flag meaning is carried by text labels, not colour alone.
- **API data boundary:** routes depend on a small `Db` interface with a Prisma
  implementation, so endpoint behaviour is tested without a database.
- **One query for the brief:** watchlist rows on/before the date are fetched in
  a single Prisma query — plenty fast for ~8 instruments × ~3 months.

## Known limitations

- `data/sample-stocks.csv` is fictional placeholder data (see top of README).
- Not deployed yet; no live URL. Docker/Postgres paths were not run in the
  build environment (see Tests).
- Single user only: no authentication, accounts, or multiple watchlists.
- No live market feed, charting, alerts, or brief caching.
- Brief queries load all rows on/before the date per watchlisted instrument;
  fine at assignment scale, would need a 21-row window query at larger scale.

## What I would improve with more time

- Integration tests against a real PostgreSQL (Testcontainers) for importer
  idempotency and migrations.
- CI workflow running tests, typecheck, and builds on every push.
- Import audit table recording each run's summary and skipped rows.
- Windowed brief query (latest 21 rows per instrument) and brief caching.
- Structured logging / health checks with database readiness.

## Time spent

Fill in honestly before submission (do not leave the placeholders):

- Planning: [X minutes]
- Importer and database: [X minutes]
- Brief engine and tests: [X minutes]
- API: [X minutes]
- Frontend: [X minutes]
- Deployment and documentation: [X minutes]
- **Total:** [X hours]

## Submission checklist

- [ ] Assignment CSV imported (placeholder replaced) and counts recorded above
- [ ] Docker or manual run verified end-to-end on your machine
- [ ] Frontend live on Vercel; API + database hosted and seeded
- [ ] Live URLs filled in above; no `.env` or secrets committed
- [ ] Time-spent section filled in
- [ ] CV attached to application email
- [ ] Private GitHub repository link included
- [ ] Current CTC, expected CTC, and notice period included in email
