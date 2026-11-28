import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { api } from '../api.js';

const PREFERRED = ['SKILL.md', 'README.md', '.claude-plugin/plugin.json', 'hooks/hooks.json'];

function formatSize(n) {
  if (n == null) return '';
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
}

// Read-only browser for one setup item's files (skill, plugin, hook script, …).
export default function FileViewer({ kind, id, title, onClose }) {
  const [listing, setListing] = useState(null);
  const [selected, setSelected] = useState(null);
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.itemFiles(kind, id)
      .then((r) => {
        setListing(r);
        const files = r.files.filter((f) => !f.dir);
        const first = PREFERRED.map((p) => files.find((f) => f.path === p)).find(Boolean) || files[0];
        if (first) setSelected(first.path);
      })
      .catch((e) => setError(e.message));
  }, [kind, id]);

  useEffect(() => {
    if (!selected) return;
    setFile(null);
    api.itemFile(kind, id, selected).then(setFile).catch((e) => setFile({ error: e.message }));
  }, [kind, id, selected]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <motion.div
      className="editor-overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        className="editor glass file-viewer"
        initial={{ scale: 0.97, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.97, opacity: 0 }}
      >
        <div className="editor-head file-viewer-head">
          <div>
            <h2>{title}</h2>
            {listing && <span className="muted mono">{listing.root}</span>}
          </div>
          <button className="btn btn-mini" onClick={onClose}>✕ Close</button>
        </div>
        {error ? (
          <p className="error-text">⚠ {error}</p>
        ) : !listing ? (
          <p className="muted">Loading files…</p>
        ) : (
          <div className="file-viewer-body">
            <ul className="file-list">
              {listing.files.map((f) => {
                const depth = f.path.split('/').length - 1;
                const name = f.path.split('/').pop();
                return (
                  <li key={f.path} style={{ paddingLeft: depth * 14 }}>
                    {f.dir ? (
                      <span className="file-dir muted">▸ {name}/</span>
                    ) : (
                      <button
                        className={`file-item ${selected === f.path ? 'active' : ''}`}
                        onClick={() => setSelected(f.path)}
                        title={`${f.path} · ${formatSize(f.size)}`}
                      >
                        {name}
                      </button>
                    )}
                  </li>
                );
              })}
              {listing.truncated && <li className="muted">… more files not shown</li>}
            </ul>
            <div className="file-content">
              {!selected ? (
                <p className="muted">No files.</p>
              ) : !file ? (
                <p className="muted">Loading…</p>
              ) : file.error ? (
                <p className="error-text">⚠ {file.error}</p>
              ) : file.binary ? (
                <p className="muted">{selected} is a binary file ({formatSize(file.size)}).</p>
              ) : (
                <>
                  <div className="muted mono file-meta">
                    {selected} · {formatSize(file.size)}{file.truncated ? ' · showing the first 512 KB' : ''}
                  </div>
                  <pre className="file-text">{file.content}</pre>
                </>
              )}
            </div>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
