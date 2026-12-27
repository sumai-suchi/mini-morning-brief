# Mini Morning Brief — Project in 50 Steps

How to use this file: steps marked **Done** were built and verified in the
build environment. Steps marked **Verify on your PC** are implemented but need
Docker/PostgreSQL on your machine to confirm. Steps marked **Your step** need
your accounts, your assignment CSV, or your judgement — they cannot be done
for you. Extract the ZIP onto `F:\` so the project is `F:\mini-morning-brief`.

## Phase 1 — Setup and data (Steps 1–6)

1. **Read the SRS, implementation plan, and README template** and treat them as the source of truth for formulas, flags, endpoints, and scope. Check: every requirement maps to a step below; no auth, live feed, or advice language is planned. Status: **Done**.
2. **Choose the stack**: Next.js + TypeScript web, Express + TypeScript API, Prisma + PostgreSQL, Python importer, Vitest, npm workspaces, plain CSS. Check: decisions recorded in `README.md` (Design decisions). Status: **Done**.
3. **Create the monorepo layout** (`apps/web`, `apps/api`, `prisma/`, `importer/`, `data/`, `docs/`, `scripts/`) with root `package.json` workspaces. Check: folders exist exactly as shown in the README structure. Status: **Done**.
4. **Add `.gitignore`, `.dockerignore`, and `.env.example`** with placeholder values only. Check: `.env`, `node_modules`, `.next`, and `dist` are ignored; no secret is committed. Status: **Done**.
5. **Generate the fictional placeholder dataset** with `scripts/generate_sample_data.py`: 8 instruments × 65 weekday rows ending 17 Dec 2026, deterministic seed, valid OHLCV. Check: `data/sample-stocks.csv` has 520 data rows; README labels it fictional. Status: **Done**.
6. **Create `data/bad-rows-example.csv`** covering bad date, zero price, open/close outside [low, high], negative/non-integer volume, empty symbol/name/sector, non-numeric price, identical duplicate, and conflicting duplicate. Check: 14 data rows exercising every rejection path. Status: **Done**.

## Phase 2 — Database and importer (Steps 7–14)

7. **Design the Prisma schema**: `Instrument` (unique symbol), `MarketData` (unique `(instrumentId, date)`, index on `(instrumentId, date DESC)`, `Decimal(18,4)` prices, `BigInt` volume), `WatchlistItem` (unique instrument). Check: constraints live in PostgreSQL, not only in app code. Status: **Done**.
8. **Author the initial migration SQL** (`prisma/migrations/20261224000000_init/migration.sql`) with tables, unique indexes, and cascading foreign keys. Check: SQL matches `schema.prisma` table/column names. Status: **Done** (live migration run is Step 46).
9. **Validate the schema and generate the Prisma client** with a dummy `DATABASE_URL`. Check: `npx prisma validate` reports valid; `npx prisma generate` succeeds. Status: **Done**.
10. **Write the importer CLI** (`importer/import_market_data.py`) with header-based CSV reading, case-insensitive headers, and `ticker`/`company` aliases. Check: missing file or missing headers exit non-zero with a clear error. Status: **Done**.
11. **Implement full row validation** (SRS FR-01): real `YYYY-MM-DD` date, non-empty symbol/name/sector, positive OHLC with `low <= open/close <= high`, non-negative integer volume, symbol trim + uppercase. Check: every skipped row logs row number, symbol, and reason. Status: **Done**.
12. **Implement the duplicate policy**: identical duplicates counted and ignored; conflicting symbol/date rows skipped and logged, first valid row kept, never an arbitrary choice. Check: bad-rows fixture reports 1 identical + 1 conflicting. Status: **Done**.
13. **Implement idempotent database writes** with `psycopg`: instrument upsert by symbol, existing-row value comparison (`already present` vs conflicting), conflict-safe insert, single transaction, summary counts, non-zero exit on DB failure. Check: code paths reviewed; summary prints read/inserted/already present/skipped invalid/duplicate/conflicting. Status: **Done** (live DB run is Step 46).
14. **Add and run `--dry-run` mode** so validation is testable without a database. Check: sample CSV reports 520 read / 520 would-insert / 0 skipped; bad-rows reports 14 read / 2 would-insert / 10 invalid / 1 duplicate / 1 conflicting. Status: **Done**.

## Phase 3 — Brief engine (Steps 15–24)

15. **Define domain types** (`BriefItem`, `BriefFacts`, `BriefFlag`, statuses `OK` / `NOT_ENOUGH_HISTORY` / `NO_DATA_FOR_DATE`) with facts as decimal strings. Check: types match the SRS API example. Status: **Done**.
16. **Implement row selection**: current row on brief date, previous trading row, previous 20 rows strictly before the date, ignoring future rows. Check: unit tests prove calendar gaps and future rows do not affect results. Status: **Done**.
17. **Implement the exact formulas** with `decimal.js`: day-change %, 20-day average volume, volume ratio, high20/low20 from previous closes. Check: +3%/−3%/unchanged and ratio tests pass. Status: **Done**.
18. **Enforce the 21-row minimum**: fewer than current + 20 prior rows returns `NOT_ENOUGH_HISTORY` with no flags; missing current row returns `NO_DATA_FOR_DATE`. Check: 20-total vs 21-total boundary tests pass. Status: **Done**.
19. **Implement all five flags** with exact thresholds (5%, 2%–5%, 2.0×, close above high20, close below low20), compared on unrounded values. Check: boundary tests at exactly 2%, 5%, 2.0× and high/low equality pass. Status: **Done**.
20. **Support multiple flags per instrument** in a stable order (move, volume, high/low). Check: a +6% high-volume new-high day yields three flags in one test. Status: **Done**.
21. **Guard zero 20-day average volume**: ratio `null`, no volume-spike flag, honest sentence, UI shows `—`. Check: dedicated zero-volume unit test passes; policy documented in README. Status: **Done**.
22. **Generate the deterministic sentence** from a template (up/down/unchanged, ₹ close with Indian grouping, ratio phrase) with no advice or prediction wording. Check: sentence tests pass, including a banned-wording assertion. Status: **Done**.
23. **Implement ordering**: Critical > Caution > Info > none, then `abs(dayChangePct)` descending, then symbol ascending; non-OK items last by symbol. Check: ordering and tie-break tests pass. Status: **Done**.
24. **Run the brief-engine test suite**. Check: 27 engine tests pass under `npm test`. Status: **Done**.

## Phase 4 — API (Steps 25–32)

25. **Create the Express app factory** with JSON parsing, CORS restricted to `CORS_ORIGIN`, `GET /health`, and a JSON 404 for unknown routes. Check: health endpoint responds when the built server runs. Status: **Done**.
26. **Define the `Db` interface and Prisma implementation** so routes are testable without a database. Check: watchlist rows for the brief are fetched in one query; dates/volumes/decimals convert to strings. Status: **Done**.
27. **Implement `GET /instruments`** sorted by symbol and **`GET /watchlist`** returning `[]` when empty. Check: API tests assert order and empty-array behaviour. Status: **Done**.
28. **Implement `POST /watchlist`** with symbol normalization, `201` new / `200` already present / `404 UNKNOWN_SYMBOL` / `400 INVALID_SYMBOL`, duplicate-safe. Check: API tests cover all four outcomes plus no-duplicate list length. Status: **Done**.
29. **Implement `DELETE /watchlist/:symbol`** with normalization, `200` on removal, `404 NOT_IN_WATCHLIST` when absent. Check: API test removes once, then expects 404. Status: **Done**.
30. **Implement `GET /brief`** with optional validated date, latest-date default, `400 INVALID_DATE`, and `404 NO_DATA_FOR_DATE` when the date is absent from the whole dataset. Check: API tests cover default date, malformed date, impossible date, and absent date. Status: **Done**.
31. **Standardize errors** as `{error:{code,message}}` and map unexpected/database failures to a safe `503` with no stack trace or credentials. Check: API test forces a DB failure and asserts the secret string is absent. Status: **Done**.
32. **Build the API and run its tests**. Check: TypeScript build and typecheck pass; 8 API tests pass (35 total with the engine). Status: **Done**.

## Phase 5 — Frontend (Steps 33–40)

33. **Scaffold the Next.js app** (App Router, TypeScript, plain responsive CSS) with title, factual intro, and informational-only footer. Check: production build compiles the single page route. Status: **Done**.
34. **Write the typed API client** using `NEXT_PUBLIC_API_URL`, surfacing server error codes/messages and network failures. Check: client throws typed errors the UI displays. Status: **Done**.
35. **Build the watchlist screen**: all instruments, “In watchlist” badge, Add/Remove buttons with pending state and success/error feedback, no duplicates. Check: toggling refreshes the brief and shows a notice. Status: **Done**.
36. **Build the brief screen**: “Data as of” label, date picker with Latest reset, one card per watchlisted instrument. Check: selecting a non-trading date shows the no-data message with retry. Status: **Done**.
37. **Render brief cards**: symbol/name/sector, close, signed day change, flag chips with level + label text, facts grid, deterministic sentence. Check: `NOT_ENOUGH_HISTORY` and `NO_DATA_FOR_DATE` cards explain themselves. Status: **Done**.
38. **Add loading, empty, and error states** for initial load, brief load, empty watchlist, and empty instrument list, each with a next action. Check: empty watchlist offers “Add instruments”; errors offer Retry. Status: **Done**.
39. **Make the layout mobile-responsive** (stacking toolbar/rows, fluid card grid, wrapping flags). Check: CSS breakpoints at 560px and `minmax(min(320px,100%),1fr)` grid. Status: **Done**.
40. **Run the Next.js production build**. Check: `npm run build --workspace=@mmb/web` succeeds with type checking. Status: **Done**.

## Phase 6 — Packaging and documentation (Steps 41–45)

41. **Write Dockerfiles** for API (migrate then start), web (standalone output, build-time API URL), and importer (Python + psycopg). Check: each image builds from the repo root context. Status: **Done** (image build itself is Step 46).
42. **Write `docker-compose.yml`**: Postgres with healthcheck and volume, API and web services, importer as a `tools` profile job. Check: Compose YAML parses; ports are 5432/4000/3000. Status: **Done**.
43. **Rewrite `README.md`** to match the implementation: F: drive Docker and manual commands, data policy with observed dry-run counts, API contract, formulas/flags, decisions, limitations, improvements, fill-in time-spent. Check: README claims nothing that was not implemented or tested. Status: **Done**.
44. **Verify everything runnable without Docker/Postgres**: installs, Prisma validate/generate, API build, 35 tests, Next build, Python byte-compile, importer dry-runs, Compose YAML. Check: all pass; DB/Docker limits stated honestly in README. Status: **Done**.
45. **Package the ZIP** excluding `node_modules`, `.next`, `dist`, and `.env`, including `package-lock.json` and this 50-step file. Check: `unzip -l` shows a single top-level `mini-morning-brief` folder and no build artifacts. Status: **Done**.

## Phase 7 — Your machine, real data, deployment, submission (Steps 46–50)

46. **Extract to `F:\mini-morning-brief` and run it**: `docker compose up --build`, then `docker compose --profile tools run --rm importer`, then open `http://localhost:3000` and add instruments. Check: importer summary shows inserted rows; re-running it shows them as already present; brief cards render. Status: **Verify on your PC**.
47. **Replace the placeholder CSV with the supplied assignment CSV**, reset the database so fictional rows do not mix in (`docker compose down -v`, then up + import), and record the real first-run and second-run counts in the README. Check: README counts match the importer output for the real file. Status: **Your step**.
48. **Provision hosted PostgreSQL and deploy the API** (Neon/Supabase + Render/Railway): set `DATABASE_URL` and `CORS_ORIGIN`, run migrations, import the assignment CSV into the hosted database. Check: hosted `GET /health` and `GET /brief` return real imported data. Status: **Your step** (needs your accounts).
49. **Deploy the web app to Vercel** with `NEXT_PUBLIC_API_URL` pointing at the hosted API, then test the live workflow (add, brief, date change, remove, mobile width). Check: live brief loads imported data with correct flags; URLs filled into the README. Status: **Your step** (needs your account).
50. **Final submission pass**: fill in time spent honestly, confirm no `.env`/secrets are committed, push the private repository, attach CV and CTC details, and practise explaining the importer, brief engine, API, schema, tests, and deployment. Check: every README submission-checklist box is ticked. Status: **Your step**.
