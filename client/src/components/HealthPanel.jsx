import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

const LEVEL_CLASS = { error: 'badge-error', warn: 'badge-warn', info: '' };

export default function HealthPanel({ version }) {
  const [checks, setChecks] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    api.checks()
      .then((r) => alive && (setChecks(r.checks), setError(null)))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [version]);

  if (error) return <p className="error-text">⚠ Checks failed: {error}</p>;
  if (!checks) return <p className="muted setup-empty">Running checks…</p>;
  if (checks.length === 0) return <p className="flash-msg">✓ All checks passed.</p>;
  return (
    <ul className="check-list">
      {checks.map((c, i) => (
        <li key={i} className="check-row glass">
          <span className={`badge ${LEVEL_CLASS[c.level]}`}>{c.level}</span>
          <div>
            <div className="check-msg">{c.message}</div>
            <div className="muted mono check-fix">{c.fix}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
