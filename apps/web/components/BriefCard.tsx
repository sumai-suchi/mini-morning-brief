import type { BriefItem } from '../lib/types';

const LEVEL_LABEL: Record<string, string> = {
  CRITICAL: 'Critical',
  CAUTION: 'Caution',
  INFO: 'Info',
};

function signedPercent(value: string): string {
  return value.startsWith('-') ? `${value}%` : `+${value}%`;
}

export default function BriefCard({ item }: { item: BriefItem }) {
  return (
    <article className="card">
      <header className="card-header">
        <div>
          <h3>{item.symbol}</h3>
          <p className="muted">
            {item.name} · {item.sector}
          </p>
        </div>
        {item.status === 'OK' && item.facts && (
          <div className="close-box">
            <span className="close-price">₹{item.facts.close}</span>
            <span className={item.facts.dayChangePct.startsWith('-') ? 'down' : 'up'}>
              {signedPercent(item.facts.dayChangePct)}
            </span>
          </div>
        )}
      </header>

      {item.status === 'NOT_ENOUGH_HISTORY' && (
        <p className="state-note">
          Not enough history — this instrument needs 21 trading days of data up to the
          selected date before facts and flags can be shown.
        </p>
      )}
      {item.status === 'NO_DATA_FOR_DATE' && (
        <p className="state-note">No data for this instrument on the selected date.</p>
      )}

      {item.status === 'OK' && item.facts && (
        <>
          {item.flags.length > 0 ? (
            <ul className="flags" aria-label="Flags">
              {item.flags.map((flag) => (
                <li key={flag.code} className={`flag flag-${flag.level.toLowerCase()}`}>
                  {LEVEL_LABEL[flag.level]} · {flag.label}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No flags for this date.</p>
          )}

          <dl className="facts">
            <div>
              <dt>Day change</dt>
              <dd>{signedPercent(item.facts.dayChangePct)}</dd>
            </div>
            <div>
              <dt>Volume vs 20-day avg</dt>
              <dd>{item.facts.volumeRatio === null ? '—' : `${item.facts.volumeRatio}×`}</dd>
            </div>
            <div>
              <dt>Previous 20-day high</dt>
              <dd>₹{item.facts.high20}</dd>
            </div>
            <div>
              <dt>Previous 20-day low</dt>
              <dd>₹{item.facts.low20}</dd>
            </div>
          </dl>

          {item.sentence && <p className="sentence">{item.sentence}</p>}
        </>
      )}
    </article>
  );
}
