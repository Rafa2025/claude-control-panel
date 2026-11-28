import React, { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { api } from '../api.js';
import FileViewer from '../components/FileViewer.jsx';
import { LIFECYCLE } from '../components/PipelineDiagram.jsx';
import HealthPanel from '../components/HealthPanel.jsx';
import ContextCost from '../components/ContextCost.jsx';
import SubTabs from '../components/SubTabs.jsx';
import SkillsManager from './SkillsManager.jsx';

const KIND_LABEL = { plugin: 'Plugins', mod: 'Mods', theme: 'Themes' };
const KIND_TITLE = { plugin: 'Plugin', mod: 'Mod', theme: 'Theme' };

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

function Empty() {
  return <p className="muted setup-empty">None</p>;
}

function sourceLabel(source) {
  return source.startsWith('plugin:') ? source.slice('plugin:'.length).replace(/^app:/, '') : source;
}

function PluginCard({ p, onToggle, busy, onOpen }) {
  const parts = Object.entries(p.components || {}).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
  const clickable = p.installed && onOpen;
  return (
    <div
      className={`skill-card glass ${p.enabled && p.installed ? 'on' : 'off'} ${clickable ? 'clickable' : ''}`}
      onClick={clickable ? () => onOpen({ kind: 'plugin', id: p.id, title: `${KIND_TITLE[p.kind] || 'Plugin'} · ${p.name}` }) : undefined}
      title={[p.description, `${p.marketplace}${p.version ? ` · v${p.version}` : ''}`, parts.join(' · ')].filter(Boolean).join('\n')}
    >
      <div className="skill-top">
        <span className="skill-name">{p.name}</span>
        {p.readOnly ? (
          <span className="skill-origin" title="Installed through the Claude desktop app">Claude app</span>
        ) : p.installed ? (
          <button
            className={`toggle ${p.enabled ? 'toggle-on' : ''}`}
            disabled={busy}
            title={p.enabled ? 'Disable' : 'Enable'}
            aria-label={p.enabled ? 'Disable' : 'Enable'}
            onClick={(e) => { e.stopPropagation(); onToggle(p); }}
          >
            <span className="toggle-knob" />
          </button>
        ) : (
          <span className="badge badge-inactive">not installed</span>
        )}
      </div>
      {p.description && <p className="skill-desc">{p.description}</p>}
    </div>
  );
}

// kind ('agent' | 'command') makes cards open their file; omit it for items without files.
function NamedList({ items, kind, onOpen }) {
  if (items.length === 0) return <Empty />;
  return (
    <div className="skills-grid">
      {items.map((it, i) => {
        const text = it.description || it.target;
        return (
          <div
            key={`${it.source}:${it.name}:${i}`}
            className={`skill-card glass on ${kind ? 'clickable' : ''}`}
            onClick={kind ? () => onOpen({ kind, id: `${it.source}|${it.name}`, title: `${kind === 'agent' ? 'Subagent' : 'Command'} · ${it.name}` }) : undefined}
            title={[text, sourceLabel(it.source), it.model && `model: ${it.model}`].filter(Boolean).join('\n')}
          >
            <div className="skill-top">
              <span className="skill-name">{it.name}</span>
            </div>
            {text && <p className={`skill-desc ${it.target ? 'mono' : ''}`}>{text}</p>}
          </div>
        );
      })}
    </div>
  );
}

function scriptName(command) {
  const first = (command || '').split(/\s+/).find((t) => t.includes('/')) || command || '';
  return first.replace(/^["']|["']$/g, '').split('/').pop();
}

function HookList({ hooks, onOpen }) {
  if (hooks.length === 0) return <Empty />;
  const events = [...LIFECYCLE, ...new Set(hooks.map((h) => h.event).filter((e) => !LIFECYCLE.includes(e)))];
  return (
    <div className="hook-table glass">
      {events.filter((e) => hooks.some((h) => h.event === e)).map((event) =>
        hooks.filter((h) => h.event === event).map((h, i) => (
          <button
            key={`${event}:${i}`}
            className="hook-row"
            title={h.command}
            onClick={() => onOpen({
              kind: 'hook',
              id: `${h.source}|${h.event}|${h.matcher ?? ''}|${h.command}`,
              title: `${h.event}${h.matcher ? ` · ${h.matcher}` : ''}`,
            })}
          >
            <span className="hook-event mono">{i === 0 ? event : ''}</span>
            <span className="hook-matcher">{h.matcher ? <span className="badge">{h.matcher}</span> : <span className="muted">all</span>}</span>
            <span className="hook-script mono">{scriptName(h.command) || h.type}</span>
            <span className="hook-source muted">{h.source === 'settings' ? '' : sourceLabel(h.source)}</span>
          </button>
        ))
      )}
    </div>
  );
}

export default function SetupView({ active = true }) {
  const [tab, setTab] = useState('skills');
  const [inv, setInv] = useState(null);
  const [error, setError] = useState(null);
  const [busyPlugin, setBusyPlugin] = useState(null);
  const [flash, setFlash] = useState(null);
  const [viewing, setViewing] = useState(null); // { kind, id, title }
  // Bumped on every reload so health checks and token costs refresh with the inventory.
  const [version, setVersion] = useState(0);

  const load = () =>
    api.inventory()
      .then((d) => { setInv(d); setError(null); setVersion((v) => v + 1); })
      .catch((e) => setError(e.message));

  // Reload whenever the page is shown — plugins may have been installed or hooks edited elsewhere.
  useEffect(() => {
    if (active) load();
  }, [active]);

  const togglePlugin = async (p) => {
    setBusyPlugin(p.id);
    try {
      await api.setPluginEnabled(p.id, !p.enabled);
      setFlash(`✓ ${p.name} ${p.enabled ? 'disabled' : 'enabled'}`);
      await load();
    } catch (e) {
      setFlash(`⚠ ${e.message}`);
    }
    setBusyPlugin(null);
  };

  if (!inv && !error) return <div className="panel glass muted">Loading…</div>;
  if (error && !inv) return <div className="panel glass error-text">⚠ Could not read setup: {error}</div>;

  const installed = inv.plugins.filter((p) => p.installed);
  const missing = inv.plugins.filter((p) => !p.installed);
  const { settings } = inv;
  const perms = settings.permissions;

  const tabs = [
    {
      id: 'skills',
      label: 'Skills',
      // personal + synced, plus skills shipped by enabled plugins (all listed in the tab)
      count: inv.skills.filter((s) => s.enabled).length
        + installed.filter((p) => p.enabled).reduce((n, p) => n + (p.components?.skills || 0), 0),
    },
    { id: 'plugins', label: 'Plugins & mods', count: installed.length },
    { id: 'hooks', label: 'Hooks', count: inv.hooks.length },
    { id: 'mcp', label: 'MCP & agents', count: inv.mcpServers.length + inv.agents.length + inv.commands.length },
    { id: 'health', label: 'Health & settings' },
  ];

  return (
    <div>
      <SubTabs tabs={tabs} value={tab} onChange={setTab} />
      {flash && <p className="flash-msg" onClick={() => setFlash(null)}>{flash}</p>}

      <AnimatePresence>
        {viewing && <FileViewer {...viewing} onClose={() => setViewing(null)} />}
      </AnimatePresence>

      {/* SkillsManager stays mounted so its search and editor state survive tab switches. */}
      <div hidden={tab !== 'skills'}><SkillsManager active={active && tab === 'skills'} /></div>

      {tab === 'plugins' && (
        <>
          {['plugin', 'mod', 'theme'].map((kind) => {
            const list = installed.filter((p) => p.kind === kind);
            return (
              <Section key={kind} title={KIND_LABEL[kind]} count={list.length}>
                {list.length === 0 ? <Empty /> : (
                  <div className="skills-grid">
                    {list.map((p) => <PluginCard key={p.id} p={p} onToggle={togglePlugin} busy={busyPlugin === p.id} onOpen={setViewing} />)}
                  </div>
                )}
              </Section>
            );
          })}
          {missing.length > 0 && (
            <Section title="Not installed" count={missing.length}>
              <div className="skills-grid">{missing.map((p) => <PluginCard key={p.id} p={p} />)}</div>
            </Section>
          )}
          <Section title="Marketplaces" count={inv.marketplaces.length}>
            <NamedList
              items={inv.marketplaces.map((m) => ({ name: m.name, target: m.source, source: 'marketplace' }))}
            />
          </Section>
        </>
      )}

      {tab === 'hooks' && (
        <HookList hooks={inv.hooks} onOpen={setViewing} />
      )}

      {tab === 'mcp' && (
        inv.mcpServers.length + inv.agents.length + inv.commands.length === 0 ? <Empty /> : (
          <>
            {inv.mcpServers.length > 0 && (
              <Section title="MCP servers" count={inv.mcpServers.length}>
                <NamedList items={inv.mcpServers} />
              </Section>
            )}
            {inv.agents.length > 0 && (
              <Section title="Subagents" count={inv.agents.length}>
                <NamedList items={inv.agents} kind="agent" onOpen={setViewing} />
              </Section>
            )}
            {inv.commands.length > 0 && (
              <Section title="Slash commands" count={inv.commands.length}>
                <NamedList items={inv.commands} kind="command" onOpen={setViewing} />
              </Section>
            )}
          </>
        )
      )}

      {tab === 'health' && (
        <>
          <Section title="Health">
            <HealthPanel version={version} />
          </Section>
          <Section title="Context cost">
            <ContextCost version={version} />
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
        </>
      )}
    </div>
  );
}
