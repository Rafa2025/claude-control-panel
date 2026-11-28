import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { api } from '../api.js';
import DiffView from '../components/DiffView.jsx';
import ModelSelect from '../components/ModelSelect.jsx';
import FileViewer from '../components/FileViewer.jsx';
import Icon from '../components/Icon.jsx';

const SKILL_TEMPLATE = `---
name: my-skill
description: What this skill does and when Claude should use it (include trigger phrases).
---

# My skill

Step-by-step instructions for Claude when this skill is active.

## Example

Show one concrete input → output example here.
`;

function NewSkillModal({ onClose, onCreated }) {
  const [mode, setMode] = useState('manual'); // 'manual' | 'ai'
  const [name, setName] = useState('');
  const [content, setContent] = useState(SKILL_TEMPLATE);
  const [description, setDescription] = useState('');
  const [model, setModel] = useState('haiku');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState(null);

  const nameOk = /^[a-z0-9][a-z0-9-]{1,63}$/.test(name);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.generateSkill(description, model);
      setName(r.name);
      setContent(r.content);
      setMode('manual'); // land in the review/edit form — nothing written yet
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.createSkill(name, content);
      onCreated(r);
    } catch (e) {
      setError(e.message);
      setBusy(false);
      setConfirming(false);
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
        className="editor glass"
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
      >
        <div className="editor-head">
          <h2>New skill</h2>
          <div className="mode-tabs">
            <button
              className={`btn btn-mini ${mode === 'manual' ? 'mode-active' : ''}`}
              onClick={() => setMode('manual')}
              disabled={busy}
            >
              Write manually
            </button>
            <button
              className={`btn btn-mini ${mode === 'ai' ? 'mode-active' : ''}`}
              onClick={() => setMode('ai')}
              disabled={busy}
            >
              Generate with AI
            </button>
          </div>
        </div>
        {error && <p className="error-text">⚠ {error}</p>}

        {mode === 'ai' ? (
          <>
            <textarea
              className="editor-textarea advisor-textarea"
              placeholder="What should the skill do, and when should Claude use it?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={busy}
              spellCheck={false}
            />
            <div className="editor-actions advisor-actions">
              <ModelSelect value={model} onChange={setModel} disabled={busy} />
              <div className="editor-actions-right">
                <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
                <button className="btn btn-primary" onClick={generate} disabled={busy || !description.trim()}>
                  {busy ? <span className="scout-spinner inline-spinner" /> : null}
                  {busy ? ' Generating…' : 'Generate draft'}
                </button>
              </div>
            </div>
          </>
        ) : confirming ? (
          <>
            <span className="muted mono">~/.claude/skills/{name}/SKILL.md</span>
            <pre className="diff new-skill-preview">{content}</pre>
            <div className="editor-actions">
              <button className="btn" onClick={() => setConfirming(false)} disabled={busy}>Back</button>
              <button className="btn btn-primary" onClick={create} disabled={busy}>
                {busy ? 'Creating…' : 'Create'}
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="new-skill-name">
              <span className="muted">Name</span>
              <input
                className="search-input advisor-answer"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="my-new-skill"
                disabled={busy}
                spellCheck={false}
              />
              {name && !nameOk && (
                <span className="error-text name-hint">lowercase letters, digits and dashes only</span>
              )}
            </label>
            <textarea
              className="editor-textarea"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              disabled={busy}
              spellCheck={false}
            />
            <div className="editor-actions">
              <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
              <button
                className="btn btn-primary"
                onClick={() => setConfirming(true)}
                disabled={busy || !nameOk || !content.trim()}
              >
                Review
              </button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

function Editor({ skill, onClose, onSaved }) {
  const [original, setOriginal] = useState(null);
  const [text, setText] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.readSkill(skill.id)
      .then(({ content }) => { setOriginal(content); setText(content); })
      .catch((e) => setError(e.message));
  }, [skill.id]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.writeSkill(skill.id, text);
      onSaved();
    } catch (e) {
      setError(e.message);
      setSaving(false);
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
        className="editor glass"
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
      >
        <div className="editor-head">
          <h2>Edit · {skill.name}</h2>
          <span className="muted mono">{skill.file}</span>
        </div>
        {error && <p className="error-text">⚠ {error}</p>}
        {original === null && !error ? (
          <p className="muted">Loading…</p>
        ) : confirming ? (
          <>
            <DiffView original={original} edited={text} />
            <div className="editor-actions">
              <button className="btn" onClick={() => setConfirming(false)}>Back</button>
              <button className="btn btn-danger" disabled={saving || text === original} onClick={save}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </>
        ) : (
          <>
            <textarea
              className="editor-textarea"
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
            />
            <div className="editor-actions">
              <button className="btn" onClick={onClose}>Cancel</button>
              <button
                className="btn btn-primary"
                disabled={text === original}
                onClick={() => setConfirming(true)}
              >
                Review
              </button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

function DeleteConfirm({ skill, onClose, onDeleted }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const match = typed === skill.id;

  const del = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteSkill(skill.id);
      onDeleted();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <motion.div className="editor-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div
        className="editor glass delete-modal"
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
      >
        <div className="editor-head">
          <h2>Delete skill</h2>
        </div>
        <p className="confirm-warning">
          Permanently deletes <span className="mono">~/.claude/skills/{skill.id}/</span>. Type its name to confirm.
        </p>
        <input
          className="search-input advisor-answer"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={skill.id}
          disabled={busy}
          spellCheck={false}
          autoFocus
        />
        {error && <p className="error-text">⚠ {error}</p>}
        <div className="editor-actions">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-danger" onClick={del} disabled={busy || !match}>
            {busy ? 'Deleting…' : 'Delete permanently'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

// Where a non-personal skill comes from; it's managed there, not here.
function originLabel(s) {
  if (s.source === 'claude.ai') return 'claude.ai';
  if (s.source.startsWith('plugin:')) return s.source.slice('plugin:'.length).replace(/^app:/, '').split('@')[0];
  return s.source;
}

function sourceTitle(s) {
  if (s.source === 'claude.ai') return 'Synced from claude.ai';
  if (s.source.startsWith('plugin:')) return `From plugin ${s.source.slice('plugin:'.length)}`;
  return s.source;
}

// Skill tool calls are recorded by invocation name: personal "x",
// synced "anthropic-skills:x", plugin "<plugin>:x".
function usedCount(usage, s) {
  const name = s.dirName || s.id;
  const plugin = s.source.startsWith('plugin:') ? s.source.slice('plugin:'.length).replace(/^app:/, '').split('@')[0] : null;
  return usage[s.id] || usage[name] || usage[`anthropic-skills:${name}`] || (plugin && usage[`${plugin}:${name}`]) || 0;
}

export default function SkillsManager({ active = true }) {
  const [skills, setSkills] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [flash, setFlash] = useState(null);
  const [query, setQuery] = useState('');
  const [usage, setUsage] = useState({});
  const [conflicts, setConflicts] = useState([]);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [viewing, setViewing] = useState(null);

  const load = () => {
    api.listSkills()
      .then(({ skills }) => setSkills(skills))
      .catch((e) => setError(e.message));
    api.skillUsage().then((r) => setUsage(r.usage || {})).catch(() => {});
    api.skillConflicts().then((r) => setConflicts(r.conflicts || [])).catch(() => {});
  };
  // Reload whenever shown: skills may have been installed from Marketplace or the AI helper.
  useEffect(() => { if (active) load(); }, [active]);

  const toggle = async (skill) => {
    // optimistic UI, revert on failure. The server physically moves the skill
    // dir in/out of skills-disabled/, so reload afterward to reflect truth.
    setSkills((s) => s.map((x) => (x.id === skill.id ? { ...x, enabled: !x.enabled } : x)));
    try {
      await api.setSkillState(skill.id, !skill.enabled);
      load();
    } catch (e) {
      setSkills((s) => s.map((x) => (x.id === skill.id ? { ...x, enabled: skill.enabled } : x)));
      setError(e.message);
    }
  };

  if (error && !skills) return <div className="panel glass error-text">⚠ {error}</div>;
  if (!skills) return <div className="panel glass muted">Scanning skill banks…</div>;

  const q = query.trim().toLowerCase();
  const visible = q
    ? skills.filter((s) =>
        [s.name, s.description, s.source, s.id].join(' ').toLowerCase().includes(q)
      )
    : skills;

  return (
    <div className="skills-view">
      <div className="view-head">
        <div className="search-box">
          <span className="search-icon">⌕</span>
          <input
            className="search-input"
            type="search"
            placeholder="Search skills…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          + New skill
        </button>
        {flash && <span className="flash-msg">{flash}</span>}
        {error && <span className="error-text">⚠ {error}</span>}
      </div>
      {conflicts.length > 0 && (
        <div className="collapse-panel glass conflicts-panel">
          <button className="collapse-head" onClick={() => setConflictsOpen(!conflictsOpen)}>
            <span className="collapse-title">
              Possible conflicts <span className="count-chip">{conflicts.length}</span>
            </span>
            <span className="muted">{conflictsOpen ? '▾' : '▸'}</span>
          </button>
          {conflictsOpen && (
            <div className="conflicts-list">
              {conflicts.map((c) => (
                <div key={`${c.a}|${c.b}`} className="conflict-row">
                  <span className="conflict-pair mono">
                    {c.a} <span className="muted">×</span> {c.b}
                  </span>
                  <span className="badge">{Math.round(c.score * 100)}% overlap</span>
                  <span className="conflict-terms muted">{c.overlap.join(', ')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {visible.length === 0 && (
        <div className="panel glass muted">No skills match “{query}”.</div>
      )}
      <div className="skills-grid">
        {visible.map((s) => (
          <motion.div
            key={s.id}
            className={`skill-card glass ${s.enabled ? 'on' : 'off'} ${s.file ? 'clickable' : ''}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            onClick={s.file ? () => setViewing(s) : undefined}
            title={[s.description, sourceTitle(s), usedCount(usage, s) > 0 ? `used ${usedCount(usage, s)}× in the last 30 days` : null]
              .filter(Boolean).join('\n')}
          >
            <div className="skill-top">
              <span className="skill-name">{s.name}</span>
              <div className="card-actions" onClick={(e) => e.stopPropagation()}>
                {s.editable && (
                  <button className="icon-btn" title="Edit" aria-label="Edit" onClick={() => setEditing(s)}>
                    <Icon name="edit" />
                  </button>
                )}
                {s.editable && (
                  <button className="icon-btn icon-danger" title="Delete" aria-label="Delete" onClick={() => setDeleting(s)}>
                    <Icon name="trash" />
                  </button>
                )}
                {s.source === 'personal' ? (
                  <button
                    className={`toggle ${s.enabled ? 'toggle-on' : ''}`}
                    title={s.enabled ? 'Disable' : 'Enable'}
                    aria-label={s.enabled ? 'Disable' : 'Enable'}
                    onClick={() => toggle(s)}
                  >
                    <span className="toggle-knob" />
                  </button>
                ) : (
                  <span className="skill-origin">{originLabel(s)}</span>
                )}
              </div>
            </div>
            <p className="skill-desc">{s.description}</p>
          </motion.div>
        ))}
      </div>
      <AnimatePresence>
        {viewing && (
          <FileViewer kind="skill" id={viewing.id} title={`Skill · ${viewing.name}`} onClose={() => setViewing(null)} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {editing && (
          <Editor
            skill={editing}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              setFlash(`✓ ${editing.name} written to disk`);
              setTimeout(() => setFlash(null), 4000);
              load();
            }}
          />
        )}
        {creating && (
          <NewSkillModal
            onClose={() => setCreating(false)}
            onCreated={(r) => {
              setCreating(false);
              setFlash(`✓ ${r.id} created`);
              setTimeout(() => setFlash(null), 4000);
              load();
            }}
          />
        )}
        {deleting && (
          <DeleteConfirm
            skill={deleting}
            onClose={() => setDeleting(null)}
            onDeleted={() => {
              setFlash(`✓ ${deleting.id} deleted`);
              setDeleting(null);
              setTimeout(() => setFlash(null), 4000);
              load();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
