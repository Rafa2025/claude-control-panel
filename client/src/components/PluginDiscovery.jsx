import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import ModelSelect from './ModelSelect.jsx';

function Card({ p, onInstalled }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const install = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.installPlugin(p.id);
      onInstalled(p);
    } catch (e) {
      setError(e.message);
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="skill-card glass on">
      <div className="skill-top">
        <span className="skill-name">{p.name}</span>
        <span className="badge">{p.marketplace}</span>
      </div>
      {p.reason && <p className="skill-desc pick-reason">✦ {p.reason}</p>}
      <p className="skill-desc">{p.description}</p>
      <div className="skill-meta">
        {p.installCount > 0 && <span className="muted mono">{p.installCount.toLocaleString()} installs</span>}
        {p.source && (
          <a className="source-link" href={p.source.replace(/\.git$/, '')} target="_blank" rel="noreferrer">source</a>
        )}
        {confirming ? (
          <>
            <button className="btn btn-mini btn-danger" disabled={busy} onClick={install}>
              {busy ? 'Installing…' : 'Confirm install'}
            </button>
            <button className="btn btn-mini" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </>
        ) : (
          <button className="btn btn-mini btn-primary" onClick={() => setConfirming(true)}>Install</button>
        )}
      </div>
      {confirming && !busy && (
        <p className="muted install-desc">
          Runs <span className="mono">claude plugin install {p.id} --scope user</span>. Plugins can add hooks
          and MCP servers that run code on your machine — check the source first.
        </p>
      )}
      {error && <p className="error-text">⚠ {error}</p>}
    </div>
  );
}

export default function PluginDiscovery({ onInstalled }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [model, setModel] = useState('haiku');
  const [picks, setPicks] = useState(null);
  const [picking, setPicking] = useState(false);

  const search = async (q) => {
    setLoading(true);
    try {
      setResult(await api.availablePlugins(q));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
    setLoading(false);
  };

  useEffect(() => { search(''); }, []);

  const pick = async () => {
    setPicking(true);
    setError(null);
    try {
      setPicks((await api.aiPickPlugins(model)).picks);
    } catch (e) {
      setError(e.message);
    }
    setPicking(false);
  };

  const installed = (p) => {
    setResult((r) => r && { ...r, plugins: r.plugins.filter((x) => x.id !== p.id) });
    setPicks((list) => list && list.filter((x) => x.id !== p.id));
    onInstalled(p);
  };

  return (
    <div>
      <div className="discover-bar">
        <form
          className="search-box"
          onSubmit={(e) => { e.preventDefault(); search(query); }}
        >
          <input
            className="search-input"
            type="search"
            placeholder="Search plugins in your marketplaces — e.g. swift, testing, git"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </form>
        <ModelSelect value={model} onChange={setModel} disabled={picking} />
        <button className="btn btn-primary" disabled={picking} onClick={pick}>
          {picking ? 'Picking…' : '✦ Pick for me'}
        </button>
      </div>
      <p className="muted setup-empty">
        “Pick for me” sends your setup summary and recent project names to the selected model and
        asks it to choose from the plugins below.
      </p>
      {error && <p className="error-text">⚠ {error}</p>}

      {picks && (
        <>
          <h4 className="discover-sub">Picked for you</h4>
          {picks.length === 0 ? <p className="muted">No confident picks.</p> : (
            <div className="skills-grid">{picks.map((p) => <Card key={p.id} p={p} onInstalled={installed} />)}</div>
          )}
        </>
      )}

      <h4 className="discover-sub">
        {query ? `Matches for “${query}”` : 'Most installed'}
        {result && <span className="muted"> · {result.total.toLocaleString()} available</span>}
      </h4>
      {loading && !result ? (
        <p className="muted">Loading the plugin catalog…</p>
      ) : result?.plugins.length === 0 ? (
        <p className="muted">No plugins match.</p>
      ) : (
        <div className="skills-grid">
          {result?.plugins.map((p) => <Card key={p.id} p={p} onInstalled={installed} />)}
        </div>
      )}
    </div>
  );
}
