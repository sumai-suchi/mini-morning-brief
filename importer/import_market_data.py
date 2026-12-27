#!/usr/bin/env python3
"""Import end-of-day market data from CSV into PostgreSQL.

Policy (SRS FR-01):
- Header-based read; header names are matched case-insensitively and a few
  common aliases (ticker/company/company_name) are accepted.
- Every row is validated. Invalid rows are skipped and logged with the CSV
  row number, symbol (if available) and reason. Nothing is silently repaired.
- Symbol is trimmed and upper-cased; name/sector are trimmed.
- Identical duplicate symbol/date rows are counted and ignored.
- Conflicting symbol/date rows (same key, different values) are skipped and
  logged - neither value is chosen arbitrarily. The first valid row for a key
  in the file is the one kept; later conflicting rows are quarantined.
- Re-running against the database is idempotent: the unique constraint on
  (instrument_id, date) plus a value comparison means identical rows count as
  "already present" and conflicting database rows are skipped and logged.
- Exit code is non-zero when the file is missing/unreadable, required headers
  are absent, or the database cannot be reached / the import fails.
  Skipped invalid rows alone do not fail the import.

Usage:
    python importer/import_market_data.py --file data/sample-stocks.csv
    python importer/import_market_data.py --file data/sample-stocks.csv --dry-run

--dry-run validates and reports counts without connecting to a database
("inserted" then means rows that would be inserted into an empty database).
DATABASE_URL is read from the environment (or --database-url).
"""

from __future__ import annotations

import argparse
import csv
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

ALIASES = {
    "date": "date",
    "symbol": "symbol",
    "ticker": "symbol",
    "name": "name",
    "company": "name",
    "company_name": "name",
    "company name": "name",
    "sector": "sector",
    "open": "open",
    "high": "high",
    "low": "low",
    "close": "close",
    "volume": "volume",
}
REQUIRED = ["date", "symbol", "name", "sector", "open", "high", "low", "close", "volume"]
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
VOLUME_RE = re.compile(r"^\d+$")


@dataclass
class ValidRow:
    row_number: int
    day: date
    symbol: str
    name: str
    sector: str
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: int

    def value_key(self) -> tuple:
        return (self.open, self.high, self.low, self.close, self.volume)


@dataclass
class Summary:
    read: int = 0
    inserted: int = 0
    already_present: int = 0
    skipped_invalid: int = 0
    duplicate_identical: int = 0
    conflicting: int = 0
    log: list[str] = field(default_factory=list)

    def skip(self, row_number: int, symbol: str, reason: str) -> None:
        self.log.append(f"row {row_number} [{symbol or '?'}] skipped: {reason}")

    def print(self, dry_run: bool) -> None:
        for line in self.log:
            print(line)
        print("Import summary" + (" (dry run - nothing written)" if dry_run else ""))
        print(f"  rows read:            {self.read}")
        print(f"  inserted:             {self.inserted}" + (" (would insert)" if dry_run else ""))
        print(f"  already present:      {self.already_present}")
        print(f"  skipped invalid:      {self.skipped_invalid}")
        print(f"  duplicate identical:  {self.duplicate_identical}")
        print(f"  conflicting skipped:  {self.conflicting}")


def parse_decimal(raw: str) -> Decimal | None:
    try:
        value = Decimal(raw)
    except (InvalidOperation, ValueError):
        return None
    return value if value.is_finite() else None


def validate_row(row_number: int, raw: dict[str, str]) -> tuple[ValidRow | None, str | None]:
    """Return (row, None) when valid, else (None, reason)."""
    symbol = (raw.get("symbol") or "").strip().upper()
    name = (raw.get("name") or "").strip()
    sector = (raw.get("sector") or "").strip()
    if not symbol:
        return None, "empty symbol"
    if not name:
        return None, "empty name"
    if not sector:
        return None, "empty sector"

    date_text = (raw.get("date") or "").strip()
    if not DATE_RE.match(date_text):
        return None, f"date '{date_text}' is not YYYY-MM-DD"
    try:
        day = date.fromisoformat(date_text)
    except ValueError:
        return None, f"date '{date_text}' is not a real calendar date"

    prices: dict[str, Decimal] = {}
    for field_name in ("open", "high", "low", "close"):
        text = (raw.get(field_name) or "").strip()
        value = parse_decimal(text)
        if value is None:
            return None, f"{field_name} '{text}' is not a number"
        if value <= 0:
            return None, f"{field_name} must be positive (got {text})"
        prices[field_name] = value

    if prices["low"] > prices["high"]:
        return None, "low is greater than high"
    if not (prices["low"] <= prices["open"] <= prices["high"]):
        return None, "open is outside [low, high]"
    if not (prices["low"] <= prices["close"] <= prices["high"]):
        return None, "close is outside [low, high]"

    volume_text = (raw.get("volume") or "").strip()
    if not VOLUME_RE.match(volume_text):
        return None, f"volume '{volume_text}' is not a non-negative integer"

    return ValidRow(
        row_number=row_number,
        day=day,
        symbol=symbol,
        name=name,
        sector=sector,
        open=prices["open"],
        high=prices["high"],
        low=prices["low"],
        close=prices["close"],
        volume=int(volume_text),
    ), None


def read_csv(path: Path) -> tuple[list[ValidRow], Summary]:
    summary = Summary()
    valid: list[ValidRow] = []
    seen: dict[tuple[str, date], ValidRow] = {}

    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.reader(handle)
        try:
            header = next(reader)
        except StopIteration:
            raise ValueError("CSV file is empty") from None
        columns: dict[str, int] = {}
        for index, title in enumerate(header):
            canonical = ALIASES.get(title.strip().lower())
            if canonical and canonical not in columns:
                columns[canonical] = index
        missing = [name for name in REQUIRED if name not in columns]
        if missing:
            raise ValueError(f"missing required CSV header(s): {', '.join(missing)}")

        for row_number, cells in enumerate(reader, start=2):
            if not cells or all(not cell.strip() for cell in cells):
                continue  # blank line, not a data row
            summary.read += 1
            raw = {
                name: (cells[columns[name]] if columns[name] < len(cells) else "")
                for name in REQUIRED
            }
            row, reason = validate_row(row_number, raw)
            if row is None:
                summary.skipped_invalid += 1
                summary.skip(row_number, (raw.get("symbol") or "").strip().upper(), reason or "invalid")
                continue
            key = (row.symbol, row.day)
            previous = seen.get(key)
            if previous is not None:
                if previous.value_key() == row.value_key():
                    summary.duplicate_identical += 1
                    summary.skip(row_number, row.symbol,
                                 f"identical duplicate of row {previous.row_number} for {row.day}")
                else:
                    summary.conflicting += 1
                    summary.skip(row_number, row.symbol,
                                 f"conflicting values for {row.day} (first seen row "
                                 f"{previous.row_number}); row quarantined, no value chosen")
                continue
            seen[key] = row
            valid.append(row)
    return valid, summary


def _psycopg_dsn(database_url: str) -> str:
    """Strip Prisma's ?schema= query parameter, which libpq/psycopg rejects."""
    parts = urlsplit(database_url)
    if not parts.query:
        return database_url
    filtered = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k != "schema"]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(filtered), parts.fragment))


def import_to_db(rows: list[ValidRow], summary: Summary, database_url: str) -> None:
    import psycopg  # lazy: --dry-run works without the driver installed

    with psycopg.connect(_psycopg_dsn(database_url)) as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                instrument_ids: dict[str, int] = {}
                for row in rows:
                    if row.symbol not in instrument_ids:
                        cur.execute(
                            """
                            INSERT INTO instruments (symbol, name, sector)
                            VALUES (%s, %s, %s)
                            ON CONFLICT (symbol) DO UPDATE SET symbol = EXCLUDED.symbol
                            RETURNING id
                            """,
                            (row.symbol, row.name, row.sector),
                        )
                        instrument_ids[row.symbol] = cur.fetchone()[0]
                    cur.execute(
                        """
                        SELECT open, high, low, close, volume FROM market_data
                        WHERE instrument_id = %s AND date = %s
                        """,
                        (instrument_ids[row.symbol], row.day),
                    )
                    existing = cur.fetchone()
                    if existing is not None:
                        existing_key = (
                            Decimal(existing[0]), Decimal(existing[1]),
                            Decimal(existing[2]), Decimal(existing[3]), int(existing[4]),
                        )
                        if existing_key == row.value_key():
                            summary.already_present += 1
                        else:
                            summary.conflicting += 1
                            summary.skip(row.row_number, row.symbol,
                                         f"conflicts with existing database row for {row.day}; "
                                         "existing row kept, incoming row quarantined")
                        continue
                    cur.execute(
                        """
                        INSERT INTO market_data
                            (instrument_id, date, open, high, low, close, volume)
                        VALUES (%s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (instrument_id, date) DO NOTHING
                        RETURNING id
                        """,
                        (instrument_ids[row.symbol], row.day, row.open, row.high,
                         row.low, row.close, row.volume),
                    )
                    if cur.fetchone() is None:
                        summary.already_present += 1
                    else:
                        summary.inserted += 1


def load_database_url_from_dotenv() -> str | None:
    """Read DATABASE_URL from ./.env or ../.env for manual local runs.

    Real environment variables always win; this only fills the gap when the
    user copied .env.example to .env as the README describes.
    """
    for candidate in (Path.cwd() / ".env", Path(__file__).resolve().parent.parent / ".env"):
        try:
            lines = candidate.read_text(encoding="utf-8").splitlines()
        except OSError:
            continue
        for line in lines:
            line = line.strip()
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import market data CSV into PostgreSQL.")
    parser.add_argument("--file", default="data/sample-stocks.csv", help="CSV file to import")
    parser.add_argument("--dry-run", action="store_true",
                        help="Validate and report counts without touching the database")
    parser.add_argument("--database-url", default=os.environ.get("DATABASE_URL") or load_database_url_from_dotenv(),
                        help="PostgreSQL URL (default: $DATABASE_URL)")
    args = parser.parse_args(argv)

    path = Path(args.file)
    if not path.is_file():
        print(f"error: CSV file not found: {path}", file=sys.stderr)
        return 1
    try:
        rows, summary = read_csv(path)
    except (OSError, ValueError) as exc:
        print(f"error: could not read CSV: {exc}", file=sys.stderr)
        return 1

    if args.dry_run:
        summary.inserted = len(rows)
        summary.print(dry_run=True)
        return 0

    if not args.database_url:
        print("error: DATABASE_URL is not set (use --database-url or the environment)",
              file=sys.stderr)
        return 1
    try:
        import_to_db(rows, summary, args.database_url)
    except Exception as exc:  # connection/driver/SQL failure: fail loudly, no partial counts
        print(f"error: database import failed: {exc}", file=sys.stderr)
        return 1
    summary.print(dry_run=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
