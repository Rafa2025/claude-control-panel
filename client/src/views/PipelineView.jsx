import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api } from '../api.js';
import PipelineDiagram from '../components/PipelineDiagram.jsx';
import HookEditor from '../components/HookEditor.jsx';
import InstructionEditor from '../components/InstructionEditor.jsx';
import PipelineAssistant from '../components/PipelineAssistant.jsx';
import PipelineAnalyst from '../components/PipelineAnalyst.jsx';

// "+" on a stage: pick a hook on one of its events, or a CLAUDE.md rule.
function StageAdd({ stage, onPick, onClose }) {
  return (
    <motion.div
      className="editor-overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div className="editor glass stage-add" initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }}>
        <div className="editor-head"><h2>{stage.title}</h2></div>
        <div className="stage-add-options">
          {stage.events.map((event) => (
            <button key={event} className="btn" onClick={() => onPick({ kind: 'hook', event })}>
              Hook <span className="muted mono">{event}</span>
            </button>
          ))}
          <button className="btn" onClick={() => onPick({ kind: 'rule' })}>
            Rule <span className="muted mono">CLAUDE.md</span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

export default function PipelineView({ active = true }) {
  const [inv, setInv] = useState(null);
  const [error, setError] = useState(null);
  // { kind: 'hook', mode, event?, hook?, initial?, onDone? } | { kind: 'rule', mode, stage?, rule?, initial?, onDone? }
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(null); // stage awaiting hook-or-rule choice
  const [flash, setFlash] = useState(null);

  const load = () =>
    api.inventory().then((d) => { setInv(d); setError(null); }).catch((e) => setError(e.message));

  // Reload whenever the page is shown — the setup may have changed on another page.
  useEffect(() => {
    if (active) load();
  }, [active]);

  const onAdd = useCallback((stage) => {
    if (stage.events.length === 0) setEditing({ kind: 'rule', mode: 'add', stage });
    else setAdding(stage);
  }, []);
  const onSelectHook = useCallback((hook) => setEditing({ kind: 'hook', mode: 'remove', hook }), []);
  const onSelectRule = useCallback((rule) => setEditing({ kind: 'rule', mode: 'remove', rule }), []);

  // Steps proposed by the AI helper open the normal editors, prefilled.
  const onAssistHook = useCallback(
    (a, markDone) => setEditing({ kind: 'hook', mode: 'add', event: a.event, initial: a, onDone: markDone }),
    []
  );
  const onAssistRemoveHook = useCallback(
    (a, markDone) => setEditing({ kind: 'hook', mode: 'remove', hook: { event: a.event, matcher: a.matcher, command: a.command }, onDone: markDone }),
    []
  );
  const onAssistRule = useCallback(
    (a, markDone) => setEditing({ kind: 'rule', mode: 'add', stage: inv.stages.find((st) => st.id === a.stage), initial: a, onDone: markDone }),
    [inv]
  );
  const onAssistRemoveRule = useCallback(
    (a, markDone) => setEditing({ kind: 'rule', mode: 'remove', rule: { stage: a.stage, text: a.text }, onDone: markDone }),
    []
  );

  if (!inv && !error) return <div className="panel glass muted">Loading…</div>;
  if (error && !inv) return <div className="panel glass error-text">⚠ Could not read setup: {error}</div>;

  const applied = () => {
    editing.onDone?.();
    setEditing(null);
    setFlash('✓ Saved');
    load();
  };

  return (
    <div className="pipeline-page">
      <div className="view-head">
        <h2 className="view-title">Session pipeline</h2>
      </div>
      <PipelineAssistant
        onAddHook={onAssistHook}
        onRemoveHook={onAssistRemoveHook}
        onAddRule={onAssistRule}
        onRemoveRule={onAssistRemoveRule}
        onChanged={load}
      />
      <PipelineAnalyst
        stages={inv.stages}
        handlers={{ onAddHook: onAssistHook, onRemoveHook: onAssistRemoveHook, onAddRule: onAssistRule, onRemoveRule: onAssistRemoveRule }}
        onChanged={load}
      />
      {flash && <p className="flash-msg" onClick={() => setFlash(null)}>{flash}</p>}
      <PipelineDiagram inventory={inv} onAdd={onAdd} onSelectHook={onSelectHook} onSelectRule={onSelectRule} />
      <AnimatePresence>
        {adding && (
          <StageAdd
            stage={adding}
            onClose={() => setAdding(null)}
            onPick={(pick) => {
              setAdding(null);
              setEditing(pick.kind === 'hook'
                ? { kind: 'hook', mode: 'add', event: pick.event }
                : { kind: 'rule', mode: 'add', stage: adding });
            }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {editing?.kind === 'hook' && (
          <HookEditor
            mode={editing.mode}
            event={editing.event}
            hook={editing.hook}
            initial={editing.initial}
            onClose={() => setEditing(null)}
            onApplied={applied}
          />
        )}
        {editing?.kind === 'rule' && (
          <InstructionEditor
            mode={editing.mode}
            stage={editing.stage}
            rule={editing.rule}
            initial={editing.initial}
            onClose={() => setEditing(null)}
            onApplied={applied}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
