import React, { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { api } from '../api.js';
import ModelSelect from './ModelSelect.jsx';
import MarketDetail from './MarketDetail.jsx';

// Two-step install (Install → Confirm), shared by the card and the detail panel.
function InstallButton({ p, onInstalled }) {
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
    <>
      {confirming ? (
        <button
          className="btn btn-mini btn-danger"
          disabled={busy}
          onClick={install}
          onMouseLeave={() => !busy && setConfirming(false)}
          title={`claude plugin install ${p.id} --scope user`}
        >
          {busy ? 'Installing…' : 'Confirm'}
        </button>
      ) : (
        <button className="btn btn-mini btn-primary" onClick={() => setConfirming(true)}>Install</button>
      )}
      {error && <span className="error-text install-error" title={error}>⚠ Failed</span>}
    </>
  );
}

function sourceUrl(p) {
  return p.source ? p.source.replace(/\.git$/, '') : null;
}

function Card({ p, onInstalled, onOpen }) {
  return (
    <div className="skill-card glass on clickable" onClick={() => onOpen(p)}>
      <div className="skill-top">
        <span className="skill-name">{p.name}</span>
        <div className="card-actions card-actions-visible" onClick={(e) => e.stopPropagation()}>
          <InstallButton p={p} onInstalled={onInstalled} />
        </div>
      </div>
      <p className={`skill-desc ${p.reason ? 'pick-reason' : ''}`}>{p.reason || p.description}</p>
    </div>
  );
}

function PluginDetail({ p, onClose, onInstalled }) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    api.pluginDetail(p.id).then(setDetail).catch(() => setDetail({}));
  }, [p.id]);

  const d = { ...p, ...(detail || {}) };
  const chips = [
    d.marketplace,
    d.category,
    d.author && `by ${d.author}`,
    d.version && `v${d.version}`,
    d.installCount > 0 && `${d.installCount.toLocaleString()} installs`,
    d.alwaysOnTokens != null && `~${d.alwaysOnTokens.toLocaleString()} tokens/session`,
    ...(d.components || []).map((c) => `${c.count} ${c.kind.toLowerCase()}`),
  ];
  const links = [
    sourceUrl(d) && { label: 'Source', href: sourceUrl(d) },
    d.homepage && d.homepage !== sourceUrl(d) && { label: 'Homepage', href: d.homepage },
  ].filter(Boolean);
  return (
    <MarketDetail
      title={d.name}
      chips={chips}
      description={d.reason ? `${d.description}\n\n✦ ${d.reason}` : d.description}
      links={links}
      doc={detail ? detail.readme || null : undefined}
      actions={<InstallButton p={p} onInstalled={(x) => { onClose(); onInstalled(x); }} />}
      onClose={onClose}
    />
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
  const [open, setOpen] = useState(null);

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
            placeholder="Search plugins…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </form>
        <ModelSelect value={model} onChange={setModel} disabled={picking} />
        <button
          className="btn btn-primary"
          disabled={picking}
          onClick={pick}
          title="Sends your setup and recent project names to the selected model"
        >
          {picking ? 'Picking…' : '✦ Pick for me'}
        </button>
      </div>
      {error && <p className="error-text">⚠ {error}</p>}

      {picks && (
        <>
          <h4 className="discover-sub">Picked for you</h4>
          {picks.length === 0 ? <p className="muted">None</p> : (
            <div className="skills-grid">{picks.map((p) => <Card key={p.id} p={p} onInstalled={installed} onOpen={setOpen} />)}</div>
          )}
        </>
      )}

      <h4 className="discover-sub">
        {query ? 'Results' : 'Most installed'}{' '}
        {result && <span className="count-chip">{result.total.toLocaleString()}</span>}
      </h4>
      {loading && !result ? (
        <p className="muted">Loading…</p>
      ) : result?.plugins.length === 0 ? (
        <p className="muted">No results</p>
      ) : (
        <div className="skills-grid">
          {result?.plugins.map((p) => <Card key={p.id} p={p} onInstalled={installed} onOpen={setOpen} />)}
        </div>
      )}
      <AnimatePresence>
        {open && <PluginDetail p={open} onClose={() => setOpen(null)} onInstalled={installed} />}
      </AnimatePresence>
    </div>
  );
}
