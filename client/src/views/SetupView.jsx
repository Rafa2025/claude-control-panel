import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { api } from '../api.js';
import PipelineDiagram from '../components/PipelineDiagram.jsx';
import HookEditor from '../components/HookEditor.jsx';
import HealthPanel from '../components/HealthPanel.jsx';
import ContextCost from '../components/ContextCost.jsx';
import PluginDiscovery from '../components/PluginDiscovery.jsx';

const KIND_LABEL = { plugin: 'Plugins', mod: 'Mods', theme: 'Themes' };

function Section({ title, count, children }) {
  return (
    <section className="setup-section">
      <h3 className="setup-heading">
        {title} {count !== undefined && <span className="count-chip">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

function Empty({ children }) {
  return <p className="muted setup-empty">{children}</p>;
}

function sourceLabel(source) {
  return source.startsWith('plugin:') ? source.slice('plugin:'.length) : source;
}

function PluginCard({ p, onToggle, busy }) {
  const parts = Object.entries(p.components || {}).filter(([, n]) => n > 0);
  return (
    <div className={`skill-card glass ${p.enabled && p.installed ? 'on' : 'off'}`}>
      <div className="skill-top">
        <span className="skill-name">{p.name}</span>
        {p.installed ? (
          <button
            className={`toggle ${p.enabled ? 'toggle-on' : ''}`}
            disabled={busy}
            title={`${p.enabled ? 'Disable' : 'Enable'} via \`claude plugin ${p.enabled ? 'disable' : 'enable'}\` — takes effect in new sessions`}
            onClick={() => onToggle(p)}
          >
            <span className="toggle-knob" />
          </button>
        ) : (
          <span className="badge badge-inactive">Not installed</span>
        )}
      </div>
      {p.description && <p className="skill-desc">{p.description}</p>}
      <div className="skill-meta">
        <span className="badge">{p.marketplace}</span>
        {p.version && <span className="muted mono">v{p.version}</span>}
        {parts.map(([k, n]) => (
          <span key={k} className="badge badge-usage">{n} {k}</span>
        ))}
      </div>
    </div>
  );
}

function NamedList({ items, empty }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <div className="skills-grid">
      {items.map((it, i) => (
        <div key={`${it.source}:${it.name}:${i}`} className="skill-card glass on">
          <div className="skill-top">
            <span className="skill-name">{it.name}</span>
            <span className="badge">{sourceLabel(it.source)}</span>
          </div>
          {(it.description || it.target) && (
            <p className={`skill-desc ${it.target ? 'mono' : ''}`}>{it.description || it.target}</p>
          )}
          {it.model && <div className="skill-meta"><span className="muted mono">model: {it.model}</span></div>}
        </div>
      ))}
    </div>
  );
}

export default function SetupView({ active = true }) {
  const [inv, setInv] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // { mode: 'add', event } | { mode: 'remove', hook }
  const [busyPlugin, setBusyPlugin] = useState(null);
  const [flash, setFlash] = useState(null);

  // Bumped on every reload so health checks and token costs refresh with the inventory.
  const [version, setVersion] = useState(0);

  const load = () =>
    api.inventory()
      .then((d) => { setInv(d); setError(null); setVersion((v) => v + 1); })
      .catch((e) => setError(e.message));

  const onAddHook = useCallback((event) => setEditing({ mode: 'add', event }), []);
  const onSelectHook = useCallback((hook) => setEditing({ mode: 'remove', hook }), []);

  const togglePlugin = async (p) => {
    setBusyPlugin(p.id);
    try {
      await api.setPluginEnabled(p.id, !p.enabled);
      setFlash(`${p.name} ${p.enabled ? 'disabled' : 'enabled'} — applies to new Claude Code sessions.`);
      await load();
    } catch (e) {
      setFlash(`⚠ ${e.message}`);
    }
    setBusyPlugin(null);
  };

  useEffect(() => {
    if (active) load();
  }, [active]);

  if (!inv && !error) return <div className="panel glass muted">Reading your Claude Code setup…</div>;
  if (error && !inv) return <div className="panel glass error-text">⚠ Could not read setup: {error}</div>;

  const installed = inv.plugins.filter((p) => p.installed);
  const missing = inv.plugins.filter((p) => !p.installed);
  const { settings } = inv;
  const perms = settings.permissions;

  const stats = [
    ['skills', inv.skills.filter((s) => s.enabled).length],
    ['plugins', installed.filter((p) => p.enabled && p.kind === 'plugin').length],
    ['mods', installed.filter((p) => p.enabled && p.kind === 'mod').length],
    ['hooks', inv.hooks.length],
    ['MCP servers', inv.mcpServers.length],
    ['agents', inv.agents.length],
    ['commands', inv.commands.length],
    ['marketplaces', inv.marketplaces.length],
  ];

  return (
    <div>
      <div className="view-head">
        <h2 className="view-title">Setup</h2>
        <span className="muted mono">user scope · ~/.claude</span>
        <button className="btn btn-mini" onClick={load}>⟳ Refresh</button>
      </div>

      <div className="setup-stats">
        {stats.map(([label, n]) => (
          <div key={label} className="stat glass">
            <span className="stat-value">{n}</span>
            <span className="stat-label muted">{label}</span>
          </div>
        ))}
      </div>

      {flash && <p className="flash-msg" onClick={() => setFlash(null)}>{flash}</p>}

      <Section title="Health">
        <HealthPanel version={version} />
      </Section>

      <Section title="Session pipeline" count={inv.hooks.length}>
        <p className="muted setup-empty">
          What loads into every session, then each lifecycle event with its hooks. Press + on an
          event to add a hook; click a settings.json hook to remove it.
        </p>
        <PipelineDiagram inventory={inv} onAddHook={onAddHook} onSelectHook={onSelectHook} />
      </Section>

      <Section title="Context cost">
        <ContextCost version={version} />
      </Section>

      <AnimatePresence>
        {editing && (
          <HookEditor
            {...editing}
            onClose={() => setEditing(null)}
            onApplied={(r) => {
              setEditing(null);
              setFlash(`settings.json updated (backup: ${r.backup}).`);
              load();
            }}
          />
        )}
      </AnimatePresence>

      {['plugin', 'mod', 'theme'].map((kind) => {
        const list = installed.filter((p) => p.kind === kind);
        return (
          <Section key={kind} title={KIND_LABEL[kind]} count={list.length}>
            {list.length === 0 ? <Empty>None installed.</Empty> : (
              <div className="skills-grid">
                {list.map((p) => <PluginCard key={p.id} p={p} onToggle={togglePlugin} busy={busyPlugin === p.id} />)}
              </div>
            )}
          </Section>
        );
      })}

      {missing.length > 0 && (
        <Section title="Listed in settings but not installed" count={missing.length}>
          <div className="skills-grid">{missing.map((p) => <PluginCard key={p.id} p={p} />)}</div>
        </Section>
      )}

      <Section title="Discover plugins">
        <PluginDiscovery
          onInstalled={(p) => {
            setFlash(`${p.name} installed — applies to new Claude Code sessions.`);
            load();
          }}
        />
      </Section>

      <Section title="MCP servers" count={inv.mcpServers.length}>
        <NamedList items={inv.mcpServers} empty="No user-level or plugin MCP servers." />
      </Section>

      <Section title="Subagents" count={inv.agents.length}>
        <NamedList items={inv.agents} empty="No user-level or plugin subagents." />
      </Section>

      <Section title="Slash commands" count={inv.commands.length}>
        <NamedList items={inv.commands} empty="No user-level or plugin commands." />
      </Section>

      <Section title="Marketplaces" count={inv.marketplaces.length}>
        <NamedList
          items={inv.marketplaces.map((m) => ({ name: m.name, target: m.source, source: 'marketplace' }))}
          empty="No marketplaces registered."
        />
      </Section>

      <Section title="Settings">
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
      </Section>
    </div>
  );
}
