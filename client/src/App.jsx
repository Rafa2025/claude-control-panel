import React, { useEffect, useState } from 'react';
import PipelineView from './views/PipelineView.jsx';
import SetupView from './views/SetupView.jsx';
import MarketplaceView from './views/MarketplaceView.jsx';
import { api } from './api.js';

function TokenCounter() {
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    let alive = true;
    const poll = () =>
      api.usage().then((u) => alive && setUsage(u)).catch(() => {});
    poll();
    const t = setInterval(poll, 15000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!usage || usage.callCount === 0) return null;
  const total = usage.inputTokens + usage.outputTokens;
  return (
    <span
      className="token-counter mono"
      title={`AI calls this server session: ${usage.callCount} (${usage.inputTokens} in / ${usage.outputTokens} out)`}
    >
      ~{total.toLocaleString()} tokens used by AI features
    </span>
  );
}

const PAGES = [
  ['pipeline', 'Pipeline'],
  ['setup', 'Setup'],
  ['market', 'Marketplace'],
];

export default function App() {
  const [view, setView] = useState('pipeline');
  return (
    <div className="app">
      <aside className="sidebar glass">
        <h1 className="app-title">
          <span className="title-bracket">✳</span> Claude Control Panel
        </h1>
        <nav className="nav">
          {PAGES.map(([id, label]) => (
            <button key={id} className={`nav-btn ${view === id ? 'active' : ''}`} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <TokenCounter />
        </div>
      </aside>
      {/* All pages stay mounted and are just hidden, so switching keeps their
          state (searches, scan results). Inactive pages get active={false}. */}
      <main className="app-main">
        <div hidden={view !== 'pipeline'}><PipelineView active={view === 'pipeline'} /></div>
        <div hidden={view !== 'setup'}><SetupView active={view === 'setup'} /></div>
        <div hidden={view !== 'market'}><MarketplaceView active={view === 'market'} /></div>
      </main>
    </div>
  );
}
