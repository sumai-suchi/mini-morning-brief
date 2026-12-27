import { describe, expect, it } from 'vitest';
import {
  buildBrief,
  buildBriefItem,
  type InstrumentWithRows,
  type MarketRow,
} from '../src/modules/brief/brief-engine';

const BRIEF_DATE = '2026-12-17';

/** 20 prior rows (2026-11-20..2026-12-16 style dates) + optional current row. */
function rows(opts: {
  priorCloses?: string[];
  priorVolumes?: number[];
  currentClose?: string;
  currentVolume?: number;
  priorCount?: number;
  includeCurrent?: boolean;
}): MarketRow[] {
  const priorCount = opts.priorCount ?? 20;
  const result: MarketRow[] = [];
  for (let i = 0; i < priorCount; i += 1) {
    const day = String(i + 1).padStart(2, '0');
    result.push({
      date: `2026-11-${day}`,
      close: opts.priorCloses?.[i] ?? '100.00',
      volume: opts.priorVolumes?.[i] ?? 1000,
    });
  }
  if (opts.includeCurrent !== false) {
    result.push({
      date: BRIEF_DATE,
      close: opts.currentClose ?? '100.00',
      volume: opts.currentVolume ?? 1000,
    });
  }
  return result;
}

function item(symbol: string, marketRows: MarketRow[]): InstrumentWithRows {
  return {
    instrument: { symbol, name: `${symbol} Ltd`, sector: 'Testing' },
    rows: marketRows,
  };
}

function single(marketRows: MarketRow[]) {
  return buildBriefItem({ symbol: 'TEST', name: 'Test Ltd', sector: 'Testing' }, marketRows, BRIEF_DATE);
}

describe('calculations', () => {
  it('day change positive: 100 -> 103 is +3.00%', () => {
    const result = single(rows({ currentClose: '103.00' }));
    expect(result.status).toBe('OK');
    expect(result.facts?.dayChangePct).toBe('3.00');
    expect(result.sentence).toContain('up 3.00%');
  });

  it('day change negative: 100 -> 97 is -3.00%', () => {
    const result = single(rows({ currentClose: '97.00' }));
    expect(result.facts?.dayChangePct).toBe('-3.00');
    expect(result.sentence).toContain('down 3.00%');
  });

  it('unchanged close says unchanged 0.00%', () => {
    const result = single(rows({ currentClose: '100.00' }));
    expect(result.facts?.dayChangePct).toBe('0.00');
    expect(result.sentence).toContain('unchanged 0.00%');
  });

  it('uses previous trading row, not calendar day, and excludes current from history', () => {
    // Prior closes: 19 x 100 then 90 (previous). Current 99 = +10% vs 90.
    const priorCloses = [...Array(19).fill('100.00'), '90.00'];
    const result = single(rows({ priorCloses, currentClose: '99.00' }));
    expect(result.facts?.dayChangePct).toBe('10.00');
    expect(result.facts?.high20).toBe('100.00');
    expect(result.facts?.low20).toBe('90.00');
  });

  it('volume ratio vs previous-20 average, current excluded', () => {
    const result = single(rows({ currentVolume: 2500 }));
    expect(result.facts?.volumeRatio).toBe('2.50');
  });

  it('20-day high/low come from previous closes only', () => {
    const priorCloses = ['80.00', '120.00', ...Array(18).fill('100.00')];
    const result = single(rows({ priorCloses, currentClose: '130.00' }));
    expect(result.facts?.high20).toBe('120.00');
    expect(result.facts?.low20).toBe('80.00');
  });

  it('ignores rows after the brief date', () => {
    const withFuture = [
      ...rows({ currentClose: '103.00' }),
      { date: '2026-12-18', close: '500.00', volume: 99999 },
    ];
    expect(single(withFuture).facts?.close).toBe('103.00');
  });

  it('decimal-safe: 0.1-style values do not drift', () => {
    const priorCloses = [...Array(19).fill('0.30'), '0.30'];
    const result = single(rows({ priorCloses, currentClose: '0.33' }));
    expect(result.facts?.dayChangePct).toBe('10.00');
  });
});

describe('flag boundaries', () => {
  it('exactly +5% is Large move (Critical)', () => {
    const result = single(rows({ currentClose: '105.00' }));
    expect(result.flags).toContainEqual({ code: 'LARGE_MOVE', label: 'Large move', level: 'CRITICAL' });
  });

  it('exactly -5% is Large move (Critical)', () => {
    expect(single(rows({ currentClose: '95.00' })).flags.map((f) => f.code)).toContain('LARGE_MOVE');
  });

  it('more than 5% down is Large move', () => {
    expect(single(rows({ currentClose: '90.00' })).flags.map((f) => f.code)).toContain('LARGE_MOVE');
  });

  it('exactly 2% is Notable move (Caution), not Large', () => {
    const codes = single(rows({ currentClose: '102.00' })).flags.map((f) => f.code);
    expect(codes).toContain('NOTABLE_MOVE');
    expect(codes).not.toContain('LARGE_MOVE');
  });

  it('just below 2% has no move flag', () => {
    const codes = single(rows({ currentClose: '101.99' })).flags.map((f) => f.code);
    expect(codes).not.toContain('NOTABLE_MOVE');
    expect(codes).not.toContain('LARGE_MOVE');
  });

  it('4.9996% rounds to 5.00 for display but is Notable, not Large (exact comparison)', () => {
    const priorCloses = [...Array(19).fill('10000.00'), '10000.00'];
    const result = single(rows({ priorCloses, currentClose: '10499.96' }));
    expect(result.facts?.dayChangePct).toBe('5.00');
    expect(result.flags.map((f) => f.code)).toContain('NOTABLE_MOVE');
    expect(result.flags.map((f) => f.code)).not.toContain('LARGE_MOVE');
  });

  it('volume ratio exactly 2.0 is Volume spike', () => {
    expect(single(rows({ currentVolume: 2000 })).flags.map((f) => f.code)).toContain('VOLUME_SPIKE');
  });

  it('volume ratio just below 2.0 has no spike flag', () => {
    expect(single(rows({ currentVolume: 1999 })).flags.map((f) => f.code)).not.toContain('VOLUME_SPIKE');
  });

  it('close above high20 is New 20-day high; equal is not', () => {
    expect(single(rows({ currentClose: '100.01' })).flags.map((f) => f.code)).toContain('NEW_20_DAY_HIGH');
    expect(single(rows({ currentClose: '100.00' })).flags.map((f) => f.code)).not.toContain('NEW_20_DAY_HIGH');
  });

  it('close below low20 is New 20-day low; equal is not', () => {
    expect(single(rows({ currentClose: '99.99' })).flags.map((f) => f.code)).toContain('NEW_20_DAY_LOW');
    expect(single(rows({ currentClose: '100.00' })).flags.map((f) => f.code)).not.toContain('NEW_20_DAY_LOW');
  });

  it('multiple flags can coexist', () => {
    const result = single(rows({ currentClose: '106.00', currentVolume: 3000 }));
    expect(result.flags.map((f) => f.code)).toEqual(['LARGE_MOVE', 'VOLUME_SPIKE', 'NEW_20_DAY_HIGH']);
  });

  it('no flags for a quiet day inside the range', () => {
    const priorCloses = ['90.00', '110.00', ...Array(18).fill('100.00')];
    expect(single(rows({ priorCloses, currentClose: '101.00' })).flags).toEqual([]);
  });
});

describe('history and availability', () => {
  it('20 total rows including current is NOT_ENOUGH_HISTORY with no flags', () => {
    const result = single(rows({ priorCount: 19, currentClose: '120.00', currentVolume: 9000 }));
    expect(result.status).toBe('NOT_ENOUGH_HISTORY');
    expect(result.flags).toEqual([]);
    expect(result.facts).toBeUndefined();
  });

  it('21 total rows including current calculates a brief', () => {
    expect(single(rows({ priorCount: 20 })).status).toBe('OK');
  });

  it('missing current-date row is NO_DATA_FOR_DATE', () => {
    const result = single(rows({ includeCurrent: false }));
    expect(result.status).toBe('NO_DATA_FOR_DATE');
    expect(result.flags).toEqual([]);
  });

  it('zero 20-day average volume: ratio null, no spike flag, honest sentence', () => {
    const result = single(rows({ priorVolumes: Array(20).fill(0), currentVolume: 5000 }));
    expect(result.status).toBe('OK');
    expect(result.facts?.volumeRatio).toBeNull();
    expect(result.flags.map((f) => f.code)).not.toContain('VOLUME_SPIKE');
    expect(result.sentence).toContain('no volume ratio is shown');
  });

  it('sentence contains no advice or prediction language', () => {
    const result = single(rows({ currentClose: '106.00', currentVolume: 3000 }));
    expect(result.sentence).not.toMatch(/buy|sell|hold|recommend|target|will|should/i);
  });
});

describe('ordering', () => {
  it('Critical > Caution > Info > none, then abs change desc, then symbol asc', () => {
    const inputs = [
      item('NONE1', rows({ priorCloses: ['90.00', '110.00', ...Array(18).fill('100.00')], currentClose: '101.00' })),
      item('INFO1', rows({ currentClose: '101.00' })), // new high only
      item('CAUTB', rows({ currentClose: '103.00' })), // notable 3%
      item('CRIT1', rows({ currentClose: '94.00' })), // large -6%
      item('CAUTA', rows({ currentClose: '97.00' })), // notable -3% (tie with CAUTB)
      item('CAUTC', rows({ currentClose: '104.00' })), // notable 4%
    ];
    const ordered = buildBrief(inputs, BRIEF_DATE).map((i) => i.symbol);
    expect(ordered).toEqual(['CRIT1', 'CAUTC', 'CAUTA', 'CAUTB', 'INFO1', 'NONE1']);
  });

  it('non-OK items come after OK items, by symbol', () => {
    const inputs = [
      item('ZZZ', rows({ priorCount: 5 })),
      item('AAA', rows({ includeCurrent: false })),
      item('MMM', rows({ currentClose: '101.00' })),
    ];
    const ordered = buildBrief(inputs, BRIEF_DATE);
    expect(ordered.map((i) => i.symbol)).toEqual(['MMM', 'AAA', 'ZZZ']);
    expect(ordered[1].status).toBe('NO_DATA_FOR_DATE');
    expect(ordered[2].status).toBe('NOT_ENOUGH_HISTORY');
  });
});
