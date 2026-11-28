import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api } from '../api.js';
import DiffView from './DiffView.jsx';

// Every write this app makes leaves a backup in data/backups/. Restoring shows
// the diff from the current file to the backup first, and backs up the current
// file, so a restore can itself be undone.
export default function HistoryPanel({ version }) {
  const [backups, setBackups] = useState(null);
  const [error, setError] = useState(null);
  const [restoring, setRestoring] = useState(null); // { name, kind, time, preview }
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(null);

  const load = () => api.backups().then((r) => { setBackups(r.backups); setError(null); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [version]);

  const open = async (b) => {
    setError(null);
    try {
      setRestoring({ ...b, preview: await api.previewRestore(b.name) });
    } catch (e) {
      setError(e.message);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      await api.restoreBackup(restoring.name, restoring.preview.before);
      setFlash(`Restored ${restoring.kind} from ${new Date(restoring.time).toLocaleString()}`);
      setRestoring(null);
      load();
    } catch (e) {
      setRestoring((r) => ({ ...r, error: e.message }));
    }
    setBusy(false);
  };

  if (error && !backups) return <p className="error-text">⚠ {error}</p>;
  if (!backups) return <p className="muted setup-empty">Loading…</p>;

  return (
    <>
      {flash && <p className="history-flash">✓ {flash}</p>}
      {error && <p className="error-text">⚠ {error}</p>}
      {backups.length === 0 ? (
        <p className="muted setup-empty">No changes yet — every hook or rule you save here is backed up first.</p>
      ) : (
        <div className="panel glass history-list">
          {backups.map((b) => (
            <div key={b.name} className="history-row">
              <span className="mono">{b.kind}</span>
              <span className="muted">{new Date(b.time).toLocaleString()}</span>
              <button className="btn btn-mini" onClick={() => open(b)}>Restore…</button>
            </div>
          ))}
        </div>
      )}
      <AnimatePresence>
        {restoring && (
          <motion.div className="editor-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="editor glass" initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}>
              <div className="editor-head">
                <h2>Restore {restoring.kind}</h2>
                <span className="muted mono">{restoring.preview.file}</span>
              </div>
              <p className="muted">
                Current file → backup from {new Date(restoring.time).toLocaleString()}. The current file is backed up before it is replaced.
              </p>
              {restoring.error && <p className="error-text">⚠ {restoring.error}</p>}
              <DiffView original={restoring.preview.before} edited={restoring.preview.after} />
              <div className="editor-actions">
                <button className="btn" onClick={() => setRestoring(null)}>Cancel</button>
                <button
                  className="btn btn-danger"
                  disabled={busy || restoring.preview.before === restoring.preview.after}
                  onClick={restore}
                >
                  {busy ? 'Restoring…' : 'Restore'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
