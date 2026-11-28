import React, { useEffect, useMemo } from 'react';
import { ReactFlow, Background, Controls, Handle, Position, useReactFlow, useStore } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

// Hook events in the order they fire during a session.
export const LIFECYCLE = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse',
  'Notification', 'SubagentStop', 'Stop', 'PreCompact', 'SessionEnd',
];

const ROW = 104;
const ITEM_W = 250;

function ContextNode({ data }) {
  return (
    <div className="pf-node pf-context">
      <span className="pf-count">{data.count}</span>
      <span className="pf-label">{data.label}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

// A stage of the session pipeline: one or more Claude Code events, plus rules.
function StageNode({ data }) {
  const { stage, empty } = data;
  return (
    <div className={`pf-node pf-event pf-stage ${empty ? 'empty' : ''}`}>
      <Handle type="target" position={Position.Top} id="top" />
      <Handle type="target" position={Position.Left} id="left" />
      <div className="pf-stage-text">
        <span className="pf-label">{stage.title}</span>
        <span className="pf-sub mono">{stage.events.length ? stage.events.join(' · ') : 'rules'}</span>
      </div>
      <button className="pf-add nodrag" title={`Add to ${stage.title}`} onClick={() => data.onAdd(stage)}>+</button>
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Right} id="right" />
    </div>
  );
}

function hookLabel(command) {
  const path = (command || '').split(/\s+/).map((t) => t.replace(/^["']|["']$/g, '')).find((t) => /^(\/[\w.]|~\/|\$\{?HOME\}?\/)/.test(t));
  if (path) return path.split('/').pop();
  return command && command.length > 34 ? `${command.slice(0, 34)}…` : command;
}

function HookNode({ data }) {
  const { hook, showEvent } = data;
  const editable = hook.source === 'settings';
  return (
    <button
      className={`pf-node pf-hook nodrag ${editable ? '' : 'readonly'}`}
      title={editable ? `${hook.command}\nClick to remove` : `${hook.command}\nFrom plugin — manage it from the plugin`}
      onClick={() => editable && data.onSelect(hook)}
    >
      <Handle type="target" position={Position.Left} />
      <span className="pf-label mono">{hookLabel(hook.command) || hook.type}</span>
      <span className="pf-sub">
        {showEvent ? `${hook.event} · ` : ''}
        {hook.matcher ? `${hook.matcher} · ` : ''}
        {hook.source === 'settings' ? 'hook' : hook.source.replace(/^plugin:/, '').replace(/^app:/, '')}
      </span>
    </button>
  );
}

// A CLAUDE.md pipeline rule — what Claude is told to do at this stage.
function RuleNode({ data }) {
  return (
    <button className="pf-node pf-hook pf-rule nodrag" title={`${data.rule.text}\nClick to remove`} onClick={() => data.onSelect(data.rule)}>
      <Handle type="target" position={Position.Left} />
      <span className="pf-label">{data.rule.text}</span>
      <span className="pf-sub">rule · CLAUDE.md</span>
    </button>
  );
}

const nodeTypes = { context: ContextNode, stage: StageNode, hook: HookNode, rule: RuleNode };
const FIT = { padding: 0.15 };

// Re-fit whenever the canvas is resized (window, phone width, page shown again)
// or the graph changes — the built-in fitView only runs once on mount.
function AutoFit() {
  const { fitView } = useReactFlow();
  const width = useStore((st) => st.width);
  const height = useStore((st) => st.height);
  const count = useStore((st) => st.nodeLookup.size);
  useEffect(() => {
    if (width && height && count) fitView(FIT);
  }, [width, height, count, fitView]);
  return null;
}

export default function PipelineDiagram({ inventory, onAdd, onSelectHook, onSelectRule }) {
  const { nodes, edges } = useMemo(() => {
    const nodes = [];
    const edges = [];
    const inv = inventory;
    const enabled = inv.plugins.filter((p) => p.enabled && p.installed);
    const stages = inv.stages;
    const firstStage = `st:${stages[0].id}`;

    // What gets loaded into every session, feeding the first stage.
    const context = [
      ['CLAUDE.md', inv.claudeMd ? 1 : 0],
      ['skills', inv.skills.filter((s) => s.enabled).length],
      ['plugins', enabled.filter((p) => p.kind === 'plugin').length],
      ['mods', enabled.filter((p) => p.kind === 'mod').length],
      ['MCP servers', inv.mcpServers.length],
      ['subagents', inv.agents.length],
      ['commands', inv.commands.length],
    ];
    context.forEach(([label, count], i) => {
      const id = `ctx:${label}`;
      nodes.push({ id, type: 'context', position: { x: 0, y: i * 62 }, data: { label, count } });
      edges.push({ id: `e:${id}`, source: id, target: firstStage, targetHandle: 'left', animated: count > 0 });
    });

    // Events not covered by a stage still show, under the last stage.
    const covered = new Set(stages.flatMap((st) => st.events));
    const stageOf = (event) => stages.find((st) => st.events.includes(event)) || stages.at(-1);

    stages.forEach((stage, i) => {
      const id = `st:${stage.id}`;
      const hooks = inv.hooks.filter((h) => stageOf(h.event).id === stage.id);
      const rules = (inv.instructions || []).filter((r) => r.stage === stage.id);
      nodes.push({
        id,
        type: 'stage',
        position: { x: 230, y: i * ROW },
        data: { stage, empty: hooks.length + rules.length === 0, onAdd },
      });
      if (i > 0) edges.push({ id: `flow:${stage.id}`, source: `st:${stages[i - 1].id}`, sourceHandle: 'bottom', target: id, targetHandle: 'top' });
      const items = [
        ...hooks.map((hook) => ({ type: 'hook', data: { hook, showEvent: stage.events.length > 1 || !covered.has(hook.event), onSelect: onSelectHook } })),
        ...rules.map((rule) => ({ type: 'rule', data: { rule, onSelect: onSelectRule } })),
      ];
      items.forEach((item, j) => {
        const iid = `${item.type}:${stage.id}:${j}`;
        nodes.push({ id: iid, type: item.type, position: { x: 500 + j * (ITEM_W + 20), y: i * ROW - 2 }, data: item.data });
        edges.push({ id: `e:${iid}`, source: id, sourceHandle: 'right', target: iid, animated: true });
      });
    });
    return { nodes, edges };
  }, [inventory, onAdd, onSelectHook, onSelectRule]);
  return (
    <div className="pipeline glass">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        fitView
        fitViewOptions={FIT}
        minZoom={0.15}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1} />
        <Controls showInteractive={false} />
        <AutoFit />
      </ReactFlow>
    </div>
  );
}
