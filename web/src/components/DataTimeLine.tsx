import React from 'react';
import { dataTime } from '../core/dataTime';

/** "Closing prices of Fri 1 Jan 2027 · data updated 2 Jan 2027, 10:50 am IST", and a warning when the prices are old. */
export const DataTimeLine: React.FC<{ asOf: string; builtAt?: string }> = ({ asOf, builtAt }) => {
  const { prices, late, updated } = dataTime(asOf, builtAt);
  return (
    <div className="kp-data-time tabular">
      <span className={`kp-dot ${late ? 'warn' : 'up'}`} aria-hidden="true" />
      <div className={late ? 'late' : undefined}>
        <span>
          {prices}
          {late && <span className="tone-warn">, {late}</span>}
        </span>
        {updated && (
          <>
            <i> · </i>
            <span>{updated}</span>
          </>
        )}
      </div>
    </div>
  );
};
