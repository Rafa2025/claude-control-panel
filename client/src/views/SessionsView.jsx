import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { api } from '../api.js';

const POLL_MS = 7000;
const LOG_POLL_MS = 3000;

function ActivityPanel({ session, onClose }) {
  const [events, setEvents] = useState(null);
  const [live, setLive] = useState(true);
  const bodyRef = useRef(null);
  // Only auto-scroll when the user is already at the bottom, so scrolling up
  // to read earlier activity doesn't get yanked back down on the next poll.
  const stickRef = useRef(true);

  useEffect(() => {
    let alive = true;
    let timer;
    setEvents(null);
    const poll = async () => {
      try {
        const r = await api.sessionActivity(session.id);
        if (alive) setEvents(r.events);
      } catch (e) {
        if (alive) setEvents([`Failed to fetch activity: ${e.message}`]);
      }
      if (alive && live) timer = setTimeout(poll, LOG_POLL_MS);
    };
    poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [session.id, live]);

  useEffect(() => {
    const el = bodyRef.current;
    if (live && el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [events, live]);

  const onBodyScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  return (
    <motion.aside
      className="log-panel glass"
      initial={{ x: 60, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 60, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
    >
      <div className="log-head">
        <h3>{session.title}</h3>
        <div className="log-head-right">
          <button
            className={`btn btn-mini ${live ? 'live-on' : ''}`}
            title={live ? 'Live — updating every 3s. Click to pause.' : 'Paused. Click to resume live updates.'}
            onClick={() => setLive((v) => !v)}
          >
            {live ? '● Live' : '❚❚ Paused'}
          </button>
          <button className="btn btn-mini" onClick={onClose}>✕</button>
        </div>
      </div>
      <div className="log-meta">
        <span className={`badge ${session.status === 'active' ? 'badge-active' : ''}`}>{session.status}</span>
        <span className="muted mono">{session.id.slice(0, 8)}</span>
        {session.cwd && <span className="muted mono">{session.cwd}</span>}
      </div>
      <pre className="log-body" ref={bodyRef} onScroll={onBodyScroll}>
        {events === null ? 'Fetching activity…' : events.join('\n') || 'No activity yet.'}
      </pre>
    </motion.aside>
  );
}

export default function SessionsView({ active = true }) {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    let timer;
    const poll = async () => {
      try {
        const r = await api.sessions();
        if (alive) { setSessions(r.sessions); setError(null); }
      } catch (e) {
        if (alive) setError(e.message);
      }
      if (alive) timer = setTimeout(poll, POLL_MS);
    };
    poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [active]);

  if (!sessions && !error) return <div className="panel glass muted">Loading sessions…</div>;
  if (error && !sessions) return <div className="panel glass error-text">⚠ Backend unreachable: {error}</div>;

  const current = sessions.find((s) => s.id === selected) || null;

  return (
    <div className="agents-view">
      <div className="view-head">
        <h2 className="view-title">
          Sessions <span className="count-chip">{sessions.length}</span>
        </h2>
        <span className="muted mono poll-note">
          last 24h · ⟳ {POLL_MS / 1000}s{error ? ` · last poll failed: ${error}` : ''}
        </span>
      </div>
      {sessions.length === 0 ? (
        <div className="panel glass offline-panel">
          <p className="muted">No Claude Code sessions in the last 24 hours.</p>
        </div>
      ) : (
        <div className="tree-wrap">
          <ul className="session-list">
            {sessions.map((s) => (
              <li key={s.id}>
                <button
                  className={`session-row glass ${s.id === selected ? 'selected' : ''}`}
                  onClick={() => setSelected(s.id === selected ? null : s.id)}
                >
                  <span className={`health-dot ${s.status === 'active' ? 'dot-ok' : 'dot-idle'}`} />
                  <span className="session-title">{s.title}</span>
                  <span className="muted mono session-meta">
                    {s.project || '—'} · {new Date(s.updatedAt).toLocaleTimeString()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <AnimatePresence>
            {current && <ActivityPanel session={current} onClose={() => setSelected(null)} />}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
