#!/usr/bin/env python3
"""Generate the clearly-labelled FICTIONAL placeholder sample data.

No assignment CSV was supplied with this build, so this script creates a
deterministic (seeded) fictional dataset: 8 instruments x 65 weekday
"trading days" ending 2026-12-17, with internally consistent OHLCV rows.
Replace data/sample-stocks.csv with the supplied assignment CSV and re-run
the importer before submission; do not present these numbers as real data.

Also writes data/bad-rows-example.csv, a small hand-designed fixture that
exercises every importer rejection path.
"""

import csv
import random
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HEADER = ["date", "symbol", "name", "sector", "open", "high", "low", "close", "volume"]

INSTRUMENTS = [
    # symbol, name, sector, start price, daily drift, volatility, base volume
    ("ALPHAENG", "Alpha Engineering Ltd", "Capital Goods", 1380.0, 0.0012, 0.014, 420_000),
    ("BETAPHAR", "Beta Pharmaceuticals Ltd", "Healthcare", 640.0, 0.0004, 0.011, 260_000),
    ("GAMMABNK", "Gamma Bank Ltd", "Financial Services", 285.0, -0.0006, 0.013, 1_150_000),
    ("DELTAIT", "Delta Information Systems Ltd", "Information Technology", 1920.0, 0.0018, 0.017, 310_000),
    ("EPSLFOOD", "Epsilon Foods Ltd", "Fast Moving Consumer Goods", 455.0, 0.0002, 0.009, 180_000),
    ("ZETAENRG", "Zeta Energy Ltd", "Energy", 720.0, -0.0011, 0.019, 540_000),
    ("THETAAUT", "Theta Auto Components Ltd", "Automobile", 980.0, 0.0009, 0.015, 390_000),
    ("IOTARETL", "Iota Retail Ltd", "Consumer Services", 510.0, 0.0015, 0.016, 610_000),
]

TRADING_DAYS = 65
END_DATE = date(2026, 12, 17)


def trading_days(end: date, count: int) -> list[date]:
    days: list[date] = []
    cursor = end
    while len(days) < count:
        if cursor.weekday() < 5:  # Monday-Friday only
            days.append(cursor)
        cursor -= timedelta(days=1)
    return list(reversed(days))


def generate_sample() -> list[list[str]]:
    days = trading_days(END_DATE, TRADING_DAYS)
    rows: list[list[str]] = []
    for symbol, name, sector, start, drift, vol, base_volume in INSTRUMENTS:
        rng = random.Random(f"mini-morning-brief::{symbol}")  # deterministic
        price = start
        for index, day in enumerate(days):
            open_price = price * (1 + rng.gauss(0, vol / 3))
            # A few deterministic larger moves / volume days so flags can occur.
            shock = 0.0
            volume_multiplier = rng.uniform(0.6, 1.5)
            if index == len(days) - 1 and symbol in {"ALPHAENG", "ZETAENRG"}:
                shock = 0.062 if symbol == "ALPHAENG" else -0.058
                volume_multiplier = rng.uniform(2.4, 3.0)
            elif index % 17 == 9:
                shock = rng.choice([-1, 1]) * rng.uniform(0.021, 0.04)
                volume_multiplier = rng.uniform(1.6, 2.6)
            close = open_price * (1 + drift + shock + rng.gauss(0, vol))
            high = max(open_price, close) * (1 + abs(rng.gauss(0, vol / 2)))
            low = min(open_price, close) * (1 - abs(rng.gauss(0, vol / 2)))
            volume = max(0, int(base_volume * volume_multiplier))
            rows.append([
                day.isoformat(), symbol, name, sector,
                f"{open_price:.2f}", f"{high:.2f}", f"{low:.2f}", f"{close:.2f}",
                str(volume),
            ])
            price = close
    rows.sort(key=lambda r: (r[0], r[1]))
    return rows


BAD_ROWS = [
    # 2 valid rows (one with messy symbol casing/spacing that normalizes)
    ["2026-12-16", " alphaeng ", "Alpha Engineering Ltd", "Capital Goods", "100.00", "105.00", "99.00", "104.00", "100000"],
    ["2026-12-17", "ALPHAENG", "Alpha Engineering Ltd", "Capital Goods", "104.00", "110.00", "103.00", "109.00", "250000"],
    # identical duplicate of the previous row -> counted, ignored
    ["2026-12-17", "ALPHAENG", "Alpha Engineering Ltd", "Capital Goods", "104.00", "110.00", "103.00", "109.00", "250000"],
    # conflicting row for same symbol/date -> skipped + logged, never chosen
    ["2026-12-17", "ALPHAENG", "Alpha Engineering Ltd", "Capital Goods", "104.00", "112.00", "103.00", "111.00", "260000"],
    # invalid: bad date format
    ["17-12-2026", "BETAPHAR", "Beta Pharmaceuticals Ltd", "Healthcare", "10.00", "11.00", "9.50", "10.50", "1000"],
    # invalid: non-positive price
    ["2026-12-17", "BETAPHAR", "Beta Pharmaceuticals Ltd", "Healthcare", "0.00", "11.00", "9.50", "10.50", "1000"],
    # invalid: low above open/close
    ["2026-12-17", "GAMMABNK", "Gamma Bank Ltd", "Financial Services", "10.00", "11.00", "10.80", "10.50", "1000"],
    # invalid: close above high
    ["2026-12-17", "DELTAIT", "Delta Information Systems Ltd", "Information Technology", "10.00", "10.40", "9.50", "10.90", "1000"],
    # invalid: negative volume
    ["2026-12-17", "EPSLFOOD", "Epsilon Foods Ltd", "Fast Moving Consumer Goods", "10.00", "11.00", "9.50", "10.50", "-5"],
    # invalid: non-integer volume
    ["2026-12-17", "ZETAENRG", "Zeta Energy Ltd", "Energy", "10.00", "11.00", "9.50", "10.50", "1000.5"],
    # invalid: empty symbol
    ["2026-12-17", "", "Theta Auto Components Ltd", "Automobile", "10.00", "11.00", "9.50", "10.50", "1000"],
    # invalid: empty name
    ["2026-12-17", "THETAAUT", "", "Automobile", "10.00", "11.00", "9.50", "10.50", "1000"],
    # invalid: empty sector
    ["2026-12-17", "IOTARETL", "Iota Retail Ltd", "", "10.00", "11.00", "9.50", "10.50", "1000"],
    # invalid: non-numeric price
    ["2026-12-17", "IOTARETL", "Iota Retail Ltd", "Consumer Services", "abc", "11.00", "9.50", "10.50", "1000"],
]


def write_csv(path: Path, rows: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(HEADER)
        writer.writerows(rows)
    print(f"Wrote {len(rows)} rows to {path.relative_to(ROOT)}")


if __name__ == "__main__":
    write_csv(ROOT / "data" / "sample-stocks.csv", generate_sample())
    write_csv(ROOT / "data" / "bad-rows-example.csv", BAD_ROWS)
