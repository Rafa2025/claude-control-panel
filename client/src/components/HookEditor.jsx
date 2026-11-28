import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { api } from '../api.js';
import DiffView from './DiffView.jsx';

// Add a hook to an event, or remove an existing settings.json hook. Nothing is
// written until the user has seen the exact settings.json diff.
// `initial` prefills an add (used by the AI helper's proposed hooks).
export default function HookEditor({ mode, event, hook, initial, onClose, onApplied }) {
  const [matcher, setMatcher] = useState(initial?.matcher || '');
  const [command, setCommand] = useState(initial?.command || '');
  const [timeout, setTimeoutSec] = useState(initial?.timeout ? String(initial.timeout) : '');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [templates, setTemplates] = useState([]);

  useEffect(() => {
    if (mode !== 'add') return;
    api.hookTemplates()
      .then((r) => setTemplates(r.templates.filter((t) => t.event === event)))
      .catch(() => {});
  }, [mode, event]);

  const useTemplate = (t) => {
    setMatcher(t.matcher || '');
    setCommand(t.command);
    setTimeoutSec(t.timeout ? String(t.timeout) : '');
  };

  const op = mode === 'remove'
    ? { action: 'remove', event: hook.event, matcher: hook.matcher, command: hook.command }
    : {
        action: 'add',
        event,
        matcher: matcher.trim() || null,
        command,
        timeout: timeout ? Number(timeout) : null,
      };

  const review = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.previewHook(op));
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.applyHook(op, preview.before);
      onApplied(r);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const title = mode === 'remove' ? `Remove hook · ${hook.event}` : `Add hook · ${event}`;

  return (
    <motion.div className="editor-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div
        className="editor glass"
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
      >
        <div className="editor-head">
          <h2>{title}</h2>
          <span className="muted mono">~/.claude/settings.json</span>
        </div>
        {error && <p className="error-text">⚠ {error}</p>}
        {preview ? (
          <>
            <DiffView original={preview.before} edited={preview.after} />
            <div className="editor-actions">
              <button className="btn" onClick={() => setPreview(null)}>Back</button>
              <button className="btn btn-danger" disabled={busy} onClick={apply}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </>
        ) : (
          <>
            {mode === 'remove' ? (
              <div className="hook-form mono">
                <div><span className="muted">matcher</span> {hook.matcher || 'all'}</div>
                <div><span className="muted">command</span> {hook.command}</div>
                {hook.timeout && <div><span className="muted">timeout</span> {hook.timeout}s</div>}
              </div>
            ) : (
              <div className="hook-form">
                {templates.length > 0 && (
                  <div className="hook-templates">
                    {templates.map((t) => (
                      <button
                        key={t.id}
                        className="btn btn-mini"
                        onClick={() => useTemplate(t)}
                        title={`${t.command}\nNeeds ${t.requires}`}
                      >
                        {t.title}
                      </button>
                    ))}
                  </div>
                )}
                <label>
                  <span className="muted">Matcher</span>
                  <input className="search-input" value={matcher} onChange={(e) => setMatcher(e.target.value)} placeholder="All tools" />
                </label>
                <label>
                  <span className="muted">Command</span>
                  <input
                    className="search-input mono"
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="$HOME/.claude/hooks/my-hook.py"
                  />
                </label>
                <label>
                  <span className="muted">Timeout (s)</span>
                  <input
                    className="search-input"
                    type="number"
                    min="1"
                    max="600"
                    value={timeout}
                    onChange={(e) => setTimeoutSec(e.target.value)}
                  />
                </label>
              </div>
            )}
            <div className="editor-actions">
              <button className="btn" onClick={onClose}>Cancel</button>
              <button
                className="btn btn-primary"
                disabled={busy || (mode === 'add' && !command.trim())}
                onClick={review}
              >
                {busy ? 'Preparing…' : 'Review'}
              </button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
