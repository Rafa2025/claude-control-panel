import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import Icon from './Icon.jsx';
import Markdown from './Markdown.jsx';

// Drop YAML frontmatter: the description is already shown above the doc.
function body(doc) {
  return doc.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}

// Detail panel for a marketplace plugin or skill.
// doc: undefined = still loading, null = none, string = README / SKILL.md.
export default function MarketDetail({ title, chips = [], description, links = [], doc, actions, onClose }) {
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
        className="editor glass market-detail"
        initial={{ scale: 0.97, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.97, opacity: 0 }}
      >
        <div className="market-detail-head">
          <h2>{title}</h2>
          <div className="market-detail-actions">
            {links.map((l) => (
              <a key={l.href} className="icon-btn" href={l.href} target="_blank" rel="noreferrer" title={l.label} aria-label={l.label}>
                <Icon name="external" />
              </a>
            ))}
            {actions}
            <button className="btn btn-mini" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </div>
        {chips.filter(Boolean).length > 0 && (
          <div className="market-chips">
            {chips.filter(Boolean).map((c, i) => <span key={`${i}:${c}`} className="badge">{c}</span>)}
          </div>
        )}
        <p className="market-desc">{description}</p>
        {doc === undefined ? (
          <p className="muted">Loading…</p>
        ) : doc ? (
          <div className="market-doc"><Markdown text={body(doc)} /></div>
        ) : null}
      </motion.div>
    </motion.div>
  );
}
