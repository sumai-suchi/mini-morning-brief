import Decimal from 'decimal.js';

/**
 * Pure, database-independent brief engine (SRS FR-06).
 *
 * All money/percentage arithmetic uses decimal.js and facts are returned as
 * decimal strings. Flag thresholds are compared against the exact,
 * unrounded values (so 4.9996% displays as 5.00 but is not a Large move).
 *
 * Zero-volume policy: if the previous-20-day average volume is zero, the
 * volume ratio is mathematically undefined. The engine returns
 * `volumeRatio: null`, raises no VOLUME_SPIKE flag, and says so in the
 * sentence, instead of dividing by zero or inventing a ratio.
 */

export type FlagLevel = 'CRITICAL' | 'CAUTION' | 'INFO';
export type FlagCode =
  | 'LARGE_MOVE'
  | 'NOTABLE_MOVE'
  | 'VOLUME_SPIKE'
  | 'NEW_20_DAY_HIGH'
  | 'NEW_20_DAY_LOW';
export type BriefStatus = 'OK' | 'NOT_ENOUGH_HISTORY' | 'NO_DATA_FOR_DATE';

export interface BriefFlag {
  code: FlagCode;
  label: string;
  level: FlagLevel;
}

export interface BriefFacts {
  close: string;
  dayChangePct: string;
  /** Null only when the 20-day average volume is zero (ratio undefined). */
  volumeRatio: string | null;
  high20: string;
  low20: string;
}

export interface BriefItem {
  symbol: string;
  name: string;
  sector: string;
  status: BriefStatus;
  facts?: BriefFacts;
  flags: BriefFlag[];
  sentence?: string;
}

export interface InstrumentIdentity {
  symbol: string;
  name: string;
  sector: string;
}

export interface MarketRow {
  /** YYYY-MM-DD */
  date: string;
  close: string | Decimal;
  volume: string | number | bigint;
}

export interface InstrumentWithRows {
  instrument: InstrumentIdentity;
  rows: MarketRow[];
}

const FLAG_DEFS: Record<FlagCode, { label: string; level: FlagLevel }> = {
  LARGE_MOVE: { label: 'Large move', level: 'CRITICAL' },
  NOTABLE_MOVE: { label: 'Notable move', level: 'CAUTION' },
  VOLUME_SPIKE: { label: 'Volume spike', level: 'CAUTION' },
  NEW_20_DAY_HIGH: { label: 'New 20-day high', level: 'INFO' },
  NEW_20_DAY_LOW: { label: 'New 20-day low', level: 'INFO' },
};

function flag(code: FlagCode): BriefFlag {
  return { code, ...FLAG_DEFS[code] };
}

/** Indian digit grouping for the sentence, e.g. 1412.71 -> 1,412.71. */
export function formatInr(value: Decimal): string {
  const fixed = value.toFixed(2);
  const [intPart, fracPart] = fixed.split('.');
  const sign = intPart.startsWith('-') ? '-' : '';
  const digits = sign ? intPart.slice(1) : intPart;
  let grouped = digits;
  if (digits.length > 3) {
    const last3 = digits.slice(-3);
    let rest = digits.slice(0, -3);
    const parts: string[] = [];
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2));
      rest = rest.slice(0, -2);
    }
    if (rest) parts.unshift(rest);
    grouped = [...parts, last3].join(',');
  }
  return `${sign}${grouped}.${fracPart}`;
}

function formatRatioForSentence(ratio: Decimal): string {
  return ratio.toFixed(2).replace(/\.?0+$/, '');
}

interface ScoredItem {
  item: BriefItem;
  absDayChangePct: Decimal | null;
}

function buildScoredItem(
  instrument: InstrumentIdentity,
  rows: MarketRow[],
  briefDate: string,
): ScoredItem {
  const base = { symbol: instrument.symbol, name: instrument.name, sector: instrument.sector };
  const upToDate = rows
    .filter((row) => row.date <= briefDate)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const current = upToDate.find((row) => row.date === briefDate);
  if (!current) {
    return { item: { ...base, status: 'NO_DATA_FOR_DATE', flags: [] }, absDayChangePct: null };
  }

  const prior = upToDate.filter((row) => row.date < briefDate);
  if (prior.length < 20) {
    // Fewer than 21 rows on/before the brief date (current + 20 prior).
    return { item: { ...base, status: 'NOT_ENOUGH_HISTORY', flags: [] }, absDayChangePct: null };
  }

  const history20 = prior.slice(-20); // 20 most recent rows strictly before brief date
  const previous = prior[prior.length - 1];

  const close = new Decimal(current.close.toString());
  const previousClose = new Decimal(previous.close.toString());
  const dayChangePct = close.minus(previousClose).div(previousClose).times(100);
  const absDayChangePct = dayChangePct.abs();

  const historyCloses = history20.map((row) => new Decimal(row.close.toString()));
  const high20 = Decimal.max(...historyCloses);
  const low20 = Decimal.min(...historyCloses);

  const averageVolume20 = history20
    .reduce((sum, row) => sum.plus(new Decimal(row.volume.toString())), new Decimal(0))
    .div(20);
  const currentVolume = new Decimal(current.volume.toString());
  const volumeRatio = averageVolume20.isZero()
    ? null
    : currentVolume.div(averageVolume20);

  const flags: BriefFlag[] = [];
  if (absDayChangePct.gte(5)) flags.push(flag('LARGE_MOVE'));
  else if (absDayChangePct.gte(2)) flags.push(flag('NOTABLE_MOVE'));
  if (volumeRatio !== null && volumeRatio.gte(2)) flags.push(flag('VOLUME_SPIKE'));
  if (close.gt(high20)) flags.push(flag('NEW_20_DAY_HIGH'));
  if (close.lt(low20)) flags.push(flag('NEW_20_DAY_LOW'));

  const direction = dayChangePct.gt(0) ? 'up' : dayChangePct.lt(0) ? 'down' : 'unchanged';
  const volumePhrase =
    volumeRatio === null
      ? 'its 20-day average volume was zero, so no volume ratio is shown'
      : `on ${formatRatioForSentence(volumeRatio)} times its 20-day average volume`;
  const sentence =
    `${instrument.symbol} closed at ₹${formatInr(close)}, ${direction} ` +
    `${absDayChangePct.toFixed(2)}%, ${volumePhrase}.`;

  return {
    item: {
      ...base,
      status: 'OK',
      facts: {
        close: close.toFixed(2),
        dayChangePct: dayChangePct.toFixed(2),
        volumeRatio: volumeRatio === null ? null : volumeRatio.toFixed(2),
        high20: high20.toFixed(2),
        low20: low20.toFixed(2),
      },
      flags,
      sentence,
    },
    absDayChangePct,
  };
}

export function buildBriefItem(
  instrument: InstrumentIdentity,
  rows: MarketRow[],
  briefDate: string,
): BriefItem {
  return buildScoredItem(instrument, rows, briefDate).item;
}

const LEVEL_RANK: Record<FlagLevel, number> = { CRITICAL: 0, CAUTION: 1, INFO: 2 };

function priorityRank(item: BriefItem): number {
  if (item.flags.length === 0) return 3;
  return Math.min(...item.flags.map((f) => LEVEL_RANK[f.level]));
}

/**
 * Ordering (SRS FR-06): highest flag level Critical > Caution > Info > none,
 * then abs(dayChangePct) descending, then symbol ascending. Non-OK items
 * (no facts) come after all OK items, ordered by symbol ascending.
 */
export function buildBrief(inputs: InstrumentWithRows[], briefDate: string): BriefItem[] {
  const scored = inputs.map(({ instrument, rows }) =>
    buildScoredItem(instrument, rows, briefDate),
  );
  scored.sort((a, b) => {
    const aOk = a.item.status === 'OK';
    const bOk = b.item.status === 'OK';
    if (aOk !== bOk) return aOk ? -1 : 1;
    if (!aOk) return a.item.symbol.localeCompare(b.item.symbol);
    const rankDiff = priorityRank(a.item) - priorityRank(b.item);
    if (rankDiff !== 0) return rankDiff;
    const changeDiff = (b.absDayChangePct ?? new Decimal(0)).comparedTo(
      a.absDayChangePct ?? new Decimal(0),
    );
    if (changeDiff !== 0) return changeDiff;
    return a.item.symbol.localeCompare(b.item.symbol);
  });
  return scored.map(({ item }) => item);
}
