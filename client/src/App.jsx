import React, { useEffect, useState } from 'react';
import PipelineView from './views/PipelineView.jsx';
import SetupView from './views/SetupView.jsx';
import MarketplaceView from './views/MarketplaceView.jsx';
import HealthView from './views/HealthView.jsx';
import { api } from './api.js';
import Icon from './components/Icon.jsx';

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
  const short = total >= 1000 ? `${(total / 1000).toFixed(total >= 10_000 ? 0 : 1)}k` : String(total);
  return (
    <span
      className="token-counter"
      title={`Tokens used by this panel's AI features since the server started\n${usage.callCount} calls · ${usage.inputTokens.toLocaleString()} in / ${usage.outputTokens.toLocaleString()} out`}
    >
      ✦ {short} tokens
    </span>
  );
}

const PAGES = [
  ['pipeline', 'Pipeline'],
  ['setup', 'Setup'],
  ['market', 'Marketplace'],
  ['health', 'Health'],
];
const PAGE_ICON = { pipeline: 'pipeline', setup: 'setup', market: 'market', health: 'health' };

export default function App() {
  const [view, setView] = useState('pipeline');
  return (
    <div className="app">
      <aside className="sidebar">
        <h1 className="app-title" title="Claude Control Panel">
          <span className="title-bracket">✳</span> Control Panel
        </h1>
        <nav className="nav" aria-label="Pages">
          {PAGES.map(([id, label]) => (
            <button
              key={id}
              className={`nav-btn ${view === id ? 'active' : ''}`}
              aria-current={view === id ? 'page' : undefined}
              aria-label={label}
              title={label}
              onClick={() => setView(id)}
            >
              <Icon name={PAGE_ICON[id]} size={17} />
              <span>{label}</span>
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
        <div hidden={view !== 'health'}><HealthView active={view === 'health'} /></div>
      </main>
    </div>
  );
}
