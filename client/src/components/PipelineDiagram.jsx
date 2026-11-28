import React, { useMemo } from 'react';
import { ReactFlow, Background, Controls, Handle, Position } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

// Hook events in the order they fire during a session.
export const LIFECYCLE = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse',
  'Notification', 'SubagentStop', 'Stop', 'PreCompact', 'SessionEnd',
];

const ROW = 96;
const HOOK_W = 250;

function ContextNode({ data }) {
  return (
    <div className="pf-node pf-context">
      <span className="pf-count">{data.count}</span>
      <span className="pf-label">{data.label}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function EventNode({ data }) {
  return (
    <div className="pf-node pf-event">
      <Handle type="target" position={Position.Top} id="top" />
      <Handle type="target" position={Position.Left} id="left" />
      <span className="pf-label mono">{data.event}</span>
      <button
        className="pf-add nodrag"
        title={`Add a hook on ${data.event}`}
        onClick={() => data.onAdd(data.event)}
      >
        +
      </button>
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Right} id="right" />
    </div>
  );
}

function HookNode({ data }) {
  const { hook } = data;
  const editable = hook.source === 'settings';
  const script = (hook.command || hook.type).split(/\s+/)[0].split('/').pop();
  return (
    <button
      className={`pf-node pf-hook nodrag ${editable ? '' : 'readonly'}`}
      title={editable ? `${hook.command}\nClick to remove` : `${hook.command}\nFrom plugin — manage it from the plugin`}
      onClick={() => editable && data.onSelect(hook)}
    >
      <Handle type="target" position={Position.Left} />
      <span className="pf-label mono">{script}</span>
      <span className="pf-sub">
        {hook.matcher ? `${hook.matcher} · ` : ''}
        {hook.source === 'settings' ? 'settings.json' : hook.source.replace(/^plugin:/, '')}
      </span>
    </button>
  );
}

const nodeTypes = { context: ContextNode, event: EventNode, hook: HookNode };

export default function PipelineDiagram({ inventory, onAddHook, onSelectHook }) {
  const { nodes, edges } = useMemo(() => {
    const nodes = [];
    const edges = [];
    const inv = inventory;
    const enabled = inv.plugins.filter((p) => p.enabled && p.installed);

    // What gets loaded into every session, feeding SessionStart.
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
      edges.push({ id: `e:${id}`, source: id, target: 'ev:SessionStart', targetHandle: 'left', animated: count > 0 });
    });

    const extra = [...new Set(inv.hooks.map((h) => h.event))].filter((e) => !LIFECYCLE.includes(e));
    [...LIFECYCLE, ...extra].forEach((event, i) => {
      const id = `ev:${event}`;
      nodes.push({ id, type: 'event', position: { x: 230, y: i * ROW }, data: { event, onAdd: onAddHook } });
      if (i > 0) {
        const prev = i - 1 < LIFECYCLE.length ? LIFECYCLE[i - 1] : extra[i - 1 - LIFECYCLE.length];
        edges.push({ id: `flow:${event}`, source: `ev:${prev}`, sourceHandle: 'bottom', target: id, targetHandle: 'top' });
      }
      inv.hooks.filter((h) => h.event === event).forEach((hook, j) => {
        const hid = `hook:${event}:${j}`;
        nodes.push({
          id: hid,
          type: 'hook',
          position: { x: 480 + j * (HOOK_W + 20), y: i * ROW - 4 },
          data: { hook, onSelect: onSelectHook },
        });
        edges.push({ id: `e:${hid}`, source: id, sourceHandle: 'right', target: hid, animated: true });
      });
    });
    return { nodes, edges };
  }, [inventory, onAddHook, onSelectHook]);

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
        fitViewOptions={{ padding: 0.15 }}
        minZoom={0.3}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
