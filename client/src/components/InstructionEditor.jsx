import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { api } from '../api.js';
import DiffView from './DiffView.jsx';

// Add or remove a pipeline rule in the managed section of ~/.claude/CLAUDE.md.
// Nothing is written until the user has seen the exact diff.
export default function InstructionEditor({ mode, stage, rule, initial, onClose, onApplied }) {
  const stageId = mode === 'remove' ? rule.stage : stage.id;
  const [text, setText] = useState(initial?.text || '');
  const [templates, setTemplates] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'add') return;
    api.hookTemplates()
      .then((r) => setTemplates((r.instructionTemplates || []).filter((t) => t.stage === stageId)))
      .catch(() => {});
  }, [mode, stageId]);

  const op = { action: mode, stage: stageId, text: mode === 'remove' ? rule.text : text };

  const review = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.previewInstruction(op));
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      onApplied(await api.applyInstruction(op, preview.before));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const title = `${mode === 'remove' ? 'Remove rule' : 'Add rule'} · ${mode === 'remove' ? rule.stage : stage.title}`;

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
          <span className="muted mono">~/.claude/CLAUDE.md</span>
        </div>
        {error && <p className="error-text">⚠ {error}</p>}
        {preview ? (
          <>
            <DiffView original={preview.before} edited={preview.after} />
            <div className="editor-actions">
              <button className="btn" onClick={() => setPreview(null)}>Back</button>
              <button className="btn btn-danger" disabled={busy} onClick={apply}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </>
        ) : (
          <>
            {mode === 'remove' ? (
              <div className="hook-form"><div>{rule.text}</div></div>
            ) : (
              <div className="hook-form">
                {templates.length > 0 && (
                  <div className="hook-templates">
                    {templates.map((t) => (
                      <button key={t.text} className="btn btn-mini" onClick={() => setText(t.text)} title={t.text}>
                        {t.text.length > 70 ? `${t.text.slice(0, 70)}…` : t.text}
                      </button>
                    ))}
                  </div>
                )}
                <label>
                  <span className="muted">Rule</span>
                  <textarea
                    className="editor-textarea rule-textarea"
                    value={text}
                    onChange={(e) => setText(e.target.value.replace(/\n/g, ' '))}
                    maxLength={800}
                    placeholder="What Claude should do at this stage"
                  />
                </label>
              </div>
            )}
            <div className="editor-actions">
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || (mode === 'add' && !text.trim())} onClick={review}>
                {busy ? 'Preparing…' : 'Review'}
              </button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
