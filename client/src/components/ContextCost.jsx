import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function ContextCost({ version }) {
  const [cost, setCost] = useState(null);
  const [error, setError] = useState(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    api.contextCost()
      .then((r) => alive && (setCost(r), setError(null)))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [version]);

  if (error) return <p className="error-text">⚠ Could not measure: {error}</p>;
  if (!cost) return <p className="muted setup-empty">Measuring (asks the claude CLI about each plugin)…</p>;

  const max = Math.max(1, ...cost.items.map((i) => i.tokens || 0));
  const nonZero = cost.items.filter((i) => i.tokens !== 0);
  const shown = showAll ? cost.items : nonZero.slice(0, 12);
  return (
    <div className="panel glass">
      <p className="cost-total">
        ~{cost.total.toLocaleString()} tokens
        <span className="muted"> loaded into every session before your first prompt</span>
      </p>
      <ul className="cost-list">
        {shown.map((it) => (
          <li key={`${it.kind}:${it.name}`} className="cost-row" title={`Measured by: ${it.method}`}>
            <span className="cost-name">{it.name} <span className="muted">· {it.kind}</span></span>
            <span className="cost-bar"><span style={{ width: `${((it.tokens || 0) / max) * 100}%` }} /></span>
            <span className="mono cost-num">{it.tokens == null ? '—' : `~${it.tokens.toLocaleString()}`}</span>
          </li>
        ))}
      </ul>
      {cost.items.length > shown.length || showAll ? (
        <button className="btn btn-mini" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show top items' : `Show all ${cost.items.length} (incl. zero-cost mods/themes)`}
        </button>
      ) : null}
      <p className="muted cost-note">
        Plugins: <span className="mono">claude plugin details</span>. Skills, subagents, commands and CLAUDE.md:
        estimated at 4 characters per token. MCP tool schemas aren't measured.
      </p>
    </div>
  );
}
