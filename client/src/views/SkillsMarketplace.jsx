import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { api } from '../api.js';
import ModelSelect from '../components/ModelSelect.jsx';
import Icon from '../components/Icon.jsx';
import MarketDetail from '../components/MarketDetail.jsx';

function InstallConfirm({ skill, isUpdate, onClose, onInstalled }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const install = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = isUpdate ? await api.installUpdate(skill.id) : await api.installSkill(skill.id);
      onInstalled(r);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <motion.div
      className="editor-overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <motion.div
        className="editor glass install-modal"
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
      >
        <div className="editor-head">
          <h2>{isUpdate ? 'Update' : 'Install'} · {skill.name}</h2>
          <span className="muted mono">{skill.url}</span>
        </div>
        <p className="confirm-warning">
          {skill.files} file{skill.files === 1 ? '' : 's'} → <span className="mono">~/.claude/skills/{skill.id}/</span>
          {isUpdate ? ' (replaces your copy)' : ''}
        </p>
        {error && <p className="error-text">⚠ {error}</p>}
        <div className="editor-actions">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={install} disabled={busy}>
            {busy ? 'Downloading…' : isUpdate ? 'Update' : 'Install'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

function AiScout({ active = true }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [topic, setTopic] = useState('');
  const [model, setModel] = useState('haiku');
  const timer = React.useRef(null);

  const activeRef = React.useRef(active);
  activeRef.current = active;

  const load = async () => {
    try {
      const d = await api.suggestions();
      setData(d);
      setError(null);
      // keep polling while a scan is in flight, but only while this tab is shown
      clearTimeout(timer.current);
      if (d.status === 'running' && activeRef.current) timer.current = setTimeout(load, 4000);
    } catch (e) {
      setError(e.message);
    }
  };

  // refresh on mount and whenever the tab becomes visible again (a scan may
  // have finished while it was hidden)
  useEffect(() => {
    if (active) load();
    return () => clearTimeout(timer.current);
  }, [active]);

  const scan = async () => {
    try {
      await api.startScan(topic, model);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const running = data?.status === 'running';

  const dismiss = async (url) => {
    // optimistic removal; reconcile from server on failure
    setData((d) => ({ ...d, suggestions: d.suggestions.filter((s) => s.url !== url) }));
    try {
      await api.dismissSuggestion(url);
    } catch {
      load();
    }
  };

  return (
    <div className="scout glass">
      <div className="scout-head">
        <h3 className="scout-title">
          AI Scout
          {running && <span className="scout-spinner" />}
        </h3>
        <ModelSelect value={model} onChange={setModel} disabled={running} />
        <div className="search-box scout-topic">
          <span className="search-icon">◎</span>
          <input
            className="search-input"
            type="text"
            placeholder="Topic"
            value={topic}
            maxLength={60}
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !running) scan(); }}
            disabled={running}
            spellCheck={false}
          />
        </div>
        <button
          className="btn btn-primary"
          onClick={scan}
          disabled={running}
          title={[
            'Web-searches with your Claude Code (spends quota)',
            data?.scannedAt && `Last scan${data.topic ? ` “${data.topic}”` : ''}: ${new Date(data.scannedAt).toLocaleString()}`,
          ].filter(Boolean).join('\n')}
        >
          {running ? 'Scanning…' : 'Scan'}
        </button>
      </div>
      {error && <p className="error-text">⚠ {error}</p>}
      {data?.error && !running && <p className="error-text">⚠ Last scan failed: {data.error}</p>}
      {data?.suggestions?.length > 0 && (
        <div className="scout-grid">
          <AnimatePresence>
          {data.suggestions.map((s, i) => (
            <motion.div
              key={s.url}
              className="scout-card"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ delay: i * 0.05 }}
            >
              <button className="scout-dismiss" title="Dismiss" onClick={() => dismiss(s.url)}>
                ✕
              </button>
              <a className="skill-name scout-link" href={s.url} target="_blank" rel="noreferrer" title={s.reason}>
                {s.name} <Icon name="external" size={12} />
              </a>
              <p className="skill-desc">{s.description}</p>
            </motion.div>
          ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

function SkillDetail({ s, repo, onClose, action }) {
  const [doc, setDoc] = useState(undefined);
  useEffect(() => {
    api.skillDoc(s.id).then((r) => setDoc(r.doc)).catch(() => setDoc(null));
  }, [s.id]);
  return (
    <MarketDetail
      title={s.name}
      chips={[repo, `${s.files} file${s.files === 1 ? '' : 's'}`, s.installed && (s.updateAvailable ? 'update available' : 'installed')]}
      description={s.description}
      links={[{ label: 'Source', href: s.url }]}
      doc={doc}
      actions={action}
      onClose={onClose}
    />
  );
}

export default function SkillsMarketplace({ active = true }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [installing, setInstalling] = useState(null);
  const [flash, setFlash] = useState(null);
  const [open, setOpen] = useState(null);

  const load = () => {
    api.marketplace()
      .then(setData)
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (error && !data) return <div className="panel glass error-text">⚠ {error}</div>;
  if (!data) return <div className="panel glass muted">Loading…</div>;

  if (!data.available) {
    return (
      <div className="panel glass offline-panel">
        <p className="error-text" title={data.error}>◌ Offline</p>
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const visible = q
    ? data.skills.filter((s) =>
        [s.name, s.description, s.id].join(' ').toLowerCase().includes(q)
      )
    : data.skills;

  const installAction = (s) =>
    s.installed && s.updateAvailable ? (
      <button className="btn btn-mini btn-update" onClick={() => setInstalling({ ...s, isUpdate: true })}>Update</button>
    ) : s.installed ? (
      <span className="badge badge-active" title={s.synced ? 'Synced from claude.ai' : undefined}>
        {s.synced ? 'Synced' : 'Installed'}
      </span>
    ) : (
      <button className="btn btn-mini btn-primary" onClick={() => setInstalling(s)}>Install</button>
    );

  return (
    <div className="skills-view">
      <div className="view-head">
        <div className="search-box">
          <span className="search-icon">⌕</span>
          <input
            className="search-input"
            type="search"
            placeholder={`Search ${data.skills.length} skills…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
        </div>
        {flash && <span className="flash-msg">{flash}</span>}
      </div>
      <AiScout active={active} />
      {visible.length === 0 && (
        <div className="panel glass muted">No results</div>
      )}
      <div className="skills-grid">
        {visible.map((s) => (
          <motion.div
            key={s.id}
            className="skill-card glass on clickable"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            onClick={() => setOpen(s)}
          >
            <div className="skill-top">
              <span className="skill-name">{s.name}</span>
              <div className="card-actions card-actions-visible" onClick={(e) => e.stopPropagation()}>
                {installAction(s)}
              </div>
            </div>
            <p className="skill-desc">{s.description}</p>
          </motion.div>
        ))}
      </div>
      <AnimatePresence>
        {open && (
          <SkillDetail
            s={open}
            repo={data.repo}
            onClose={() => setOpen(null)}
            action={<span onClick={() => setOpen(null)}>{installAction(open)}</span>}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {installing && (
          <InstallConfirm
            skill={installing}
            isUpdate={Boolean(installing.isUpdate)}
            onClose={() => setInstalling(null)}
            onInstalled={(r) => {
              setInstalling(null);
              setFlash(`✓ ${r.id} ${r.updated ? 'updated' : 'installed'} (${r.files.length} files)`);
              setTimeout(() => setFlash(null), 5000);
              load();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
