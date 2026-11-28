import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import HealthPanel from '../components/HealthPanel.jsx';
import ContextCost from '../components/ContextCost.jsx';
import HistoryPanel from '../components/HistoryPanel.jsx';

function Section({ title, children }) {
  return (
    <section className="setup-section">
      <h3 className="setup-heading">{title}</h3>
      {children}
    </section>
  );
}

export default function HealthView({ active = true }) {
  const [inv, setInv] = useState(null);
  const [error, setError] = useState(null);
  // Bumped each time the page is shown, so checks and token costs re-run after
  // changes made on other pages.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!active) return;
    setVersion((v) => v + 1);
    api.inventory().then((d) => { setInv(d); setError(null); }).catch((e) => setError(e.message));
  }, [active]);

  if (!version) return null;
  const settings = inv?.settings;
  const perms = settings?.permissions;

  return (
    <div>
      <div className="view-head">
        <h2 className="view-title">Health</h2>
      </div>
      <Section title="Checks">
        <HealthPanel version={version} />
      </Section>
      <Section title="Context cost">
        <ContextCost version={version} />
      </Section>
      <Section title="History">
        <HistoryPanel version={version} />
      </Section>
      <Section title="Settings">
        {error && !inv ? (
          <p className="error-text">⚠ {error}</p>
        ) : !inv ? (
          <p className="muted setup-empty">Loading…</p>
        ) : (
          <div className="panel glass setup-settings mono">
            <div><span className="muted">model</span> {settings.model || 'default'}</div>
            <div><span className="muted">theme</span> {settings.theme || 'default'}</div>
            <div><span className="muted">output style</span> {settings.outputStyle || 'default'}</div>
            <div><span className="muted">status line</span> {settings.statusLine || 'none'}</div>
            <div><span className="muted">permission mode</span> {perms.defaultMode || 'default'}</div>
            <div>
              <span className="muted">permission rules</span> {perms.allow.length} allow · {perms.ask.length} ask · {perms.deny.length} deny
            </div>
            <div><span className="muted">env</span> {settings.envKeys.join(', ') || 'none'}</div>
            <div>
              <span className="muted">CLAUDE.md</span>{' '}
              {inv.claudeMd ? `${inv.claudeMd.path} · ${(inv.claudeMd.bytes / 1024).toFixed(1)} KB` : 'none'}
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
