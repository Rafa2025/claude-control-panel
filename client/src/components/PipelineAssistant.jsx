import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import ModelSelect from './ModelSelect.jsx';

// Two-click action (label → confirm) for installs / disables proposed by the helper.
function ConfirmButton({ label, busyLabel, run, title, onDone }) {
  const [stage, setStage] = useState('idle'); // idle | confirm | busy | error
  const [error, setError] = useState(null);
  const go = async () => {
    setStage('busy');
    try {
      await run();
      onDone();
    } catch (e) {
      setError(e.message);
      setStage('error');
    }
  };
  if (stage === 'confirm' || stage === 'busy') {
    return (
      <button
        className="btn btn-mini btn-danger"
        disabled={stage === 'busy'}
        onClick={go}
        onMouseLeave={() => stage === 'confirm' && setStage('idle')}
        title={title}
      >
        {stage === 'busy' ? busyLabel : 'Confirm'}
      </button>
    );
  }
  return (
    <>
      {stage === 'error' && <span className="error-text install-error" title={error}>⚠ Failed</span>}
      <button className="btn btn-mini btn-primary" onClick={() => setStage('confirm')}>{label}</button>
    </>
  );
}

const TYPE_LABEL = {
  hook: '+ hook',
  'remove-hook': '− hook',
  plugin: '+ plugin',
  'disable-plugin': '− plugin',
  skill: '+ skill',
  rule: '+ rule',
  'remove-rule': '− rule',
};

function stepTitle(a) {
  if (a.type === 'rule' || a.type === 'remove-rule') return `${a.stage} — ${a.text}`;
  if (a.type === 'hook' || a.type === 'remove-hook') {
    // A script path reads best as its file name; an inline command as its start.
    const path = a.command.split(/\s+/).map((t) => t.replace(/^["']|["']$/g, '')).find((t) => /^(\/|~\/|\$\{?HOME\}?\/)/.test(t));
    const label = path ? path.split('/').pop() : a.command.length > 48 ? `${a.command.slice(0, 48)}…` : a.command;
    return `${a.event}${a.matcher ? ` · ${a.matcher}` : ''} — ${label}`;
  }
  return a.name;
}

function describe(a) {
  return `${TYPE_LABEL[a.type]} ${stepTitle(a)}`;
}

export default function PipelineAssistant({ onAddHook, onRemoveHook, onAddRule, onRemoveRule, onChanged }) {
  const [text, setText] = useState('');
  const [model, setModel] = useState('haiku');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // [{ role: 'user' | 'assistant', text, actions?, done?: number[] }]
  const [messages, setMessages] = useState([]);
  const threadRef = useRef(null);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  // Only the latest reply's plan is actionable. A reply with no actions (e.g. a
  // clarifying question) retires every earlier plan rather than leaving it live.
  const lastPlan = messages.map((m, i) => (m.role === 'assistant' ? i : -1)).filter((i) => i >= 0).at(-1);

  const markDone = (mi, ai) => {
    setMessages((ms) => ms.map((m, i) => (i === mi ? { ...m, done: [...(m.done || []), ai] } : m)));
    onChanged();
  };

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    const next = [...messages, { role: 'user', text: t }];
    setMessages(next);
    setText('');
    setBusy(true);
    setError(null);
    // Tell the advisor which proposed steps were applied (the setup itself is re-read server-side).
    const wire = next.map((m) => {
      const applied = (m.done || []).map((i) => describe(m.actions[i]));
      return { role: m.role, text: applied.length ? `${m.text}\n[Developer applied: ${applied.join('; ')}]` : m.text };
    });
    try {
      const r = await api.assistPipeline(wire, model);
      setMessages((ms) => [...ms, { role: 'assistant', text: r.reply || '…', actions: r.actions, done: [] }]);
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };

  const step = (m, mi, a, ai) => {
    const done = (m.done || []).includes(ai);
    const active = mi === lastPlan && !done;
    let control = null;
    if (done) control = <span className="flash-msg">✓</span>;
    else if (!active) control = null;
    else if (a.type === 'hook') control = <button className="btn btn-mini btn-primary" onClick={() => onAddHook(a, () => markDone(mi, ai))}>Review</button>;
    else if (a.type === 'remove-hook') control = <button className="btn btn-mini btn-primary" onClick={() => onRemoveHook(a, () => markDone(mi, ai))}>Review</button>;
    else if (a.type === 'rule') control = <button className="btn btn-mini btn-primary" onClick={() => onAddRule(a, () => markDone(mi, ai))}>Review</button>;
    else if (a.type === 'remove-rule') control = <button className="btn btn-mini btn-primary" onClick={() => onRemoveRule(a, () => markDone(mi, ai))}>Review</button>;
    else if (a.type === 'plugin') {
      control = <ConfirmButton label="Install" busyLabel="Installing…" title={`claude plugin install ${a.id} --scope user`} run={() => api.installPlugin(a.id)} onDone={() => markDone(mi, ai)} />;
    } else if (a.type === 'disable-plugin') {
      control = <ConfirmButton label="Disable" busyLabel="Disabling…" title={`claude plugin disable ${a.id} --scope user`} run={() => api.setPluginEnabled(a.id, false)} onDone={() => markDone(mi, ai)} />;
    } else if (a.type === 'skill') {
      control = <ConfirmButton label="Install" busyLabel="Installing…" title={`anthropics/skills → ~/.claude/skills/${a.id}/`} run={() => api.installSkill(a.id)} onDone={() => markDone(mi, ai)} />;
    }
    return (
      <div
        key={ai}
        className={`assistant-step ${done ? 'done' : ''} ${mi !== lastPlan ? 'stale' : ''}`}
        title={a.command || a.text || a.description}
      >
        <span className={`badge ${a.type.startsWith('remove') || a.type.startsWith('disable') ? 'badge-warn' : ''}`}>{TYPE_LABEL[a.type]}</span>
        <div className="assistant-step-text">
          <span className="assistant-step-title">{stepTitle(a)}</span>
          <span className="muted">{a.why}</span>
        </div>
        {control}
      </div>
    );
  };

  return (
    <div className="assistant glass">
      {messages.length > 0 && (
        <div className="assistant-thread" ref={threadRef}>
          {messages.map((m, mi) => (
            <div key={mi} className={`chat-msg chat-${m.role}`}>
              <div className="chat-bubble">{m.text}</div>
              {m.actions?.length > 0 && <div className="assistant-plan">{m.actions.map((a, ai) => step(m, mi, a, ai))}</div>}
            </div>
          ))}
          {busy && <div className="chat-msg chat-assistant"><div className="chat-bubble muted">Thinking…</div></div>}
        </div>
      )}
      {error && <p className="error-text">⚠ {error}</p>}
      <form className="assistant-bar" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input
          className="assistant-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={messages.length ? 'Reply…' : 'Describe how you work or what you want… e.g. notify me when Claude finishes'}
          disabled={busy}
        />
        <ModelSelect value={model} onChange={setModel} disabled={busy} />
        <button className="btn btn-primary" disabled={busy || !text.trim()} title="Nothing changes until you apply a step">
          {busy ? '…' : messages.length ? 'Send' : '✦ Plan'}
        </button>
        {messages.length > 0 && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => { setMessages([]); setError(null); }}
            title="Start over"
          >
            New
          </button>
        )}
      </form>
    </div>
  );
}
