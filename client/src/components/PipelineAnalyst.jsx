import React, { useState } from 'react';
import { api } from '../api.js';
import ModelSelect from './ModelSelect.jsx';
import { ActionStep } from './PipelineAssistant.jsx';

// Audits the pipeline against how it behaved in recent sessions (transcripts),
// health checks and always-on context cost; returns a scored report whose fixes
// go through the same editors as the advisor's steps. Nothing changes until applied.
export default function PipelineAnalyst({ handlers, stages, onChanged }) {
  const [model, setModel] = useState('sonnet');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(null);
  const [done, setDone] = useState([]); // "findingIndex:actionIndex"

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setReport(await api.analyzePipeline(model));
      setDone([]);
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };

  const stageTitle = (id) => stages.find((st) => st.id === id)?.title;
  const ev = report?.evidence;

  return (
    <div className="analyst glass">
      <div className="analyst-bar">
        <div className="analyst-intro">
          <span className="analyst-name">Pipeline analyst</span>
          <span className="muted">Audits your pipeline against the last two weeks of sessions, health checks and context cost.</span>
        </div>
        <ModelSelect value={model} onChange={setModel} disabled={busy} />
        <button className="btn btn-primary" disabled={busy} onClick={run}>
          {busy ? 'Analyzing…' : report ? 'Re-analyze' : 'Analyze'}
        </button>
      </div>
      {busy && <p className="muted analyst-status">Reading recent sessions and asking {model}… this can take a minute.</p>}
      {error && <p className="error-text">⚠ {error}</p>}
      {report && !busy && (
        <div className="analyst-report">
          <div className="analyst-head">
            {report.score != null && (
              <div className={`analyst-score ${report.score >= 75 ? 'good' : report.score >= 50 ? 'ok' : 'poor'}`} title="Overall pipeline quality, 0–100">
                {report.score}
              </div>
            )}
            <div>
              <p className="analyst-summary">{report.summary}</p>
              <p className="muted analyst-evidence">
                {ev.sessions} sessions · {ev.prompts} prompts · last {ev.windowDays} days · {ev.checks} health findings · ~{ev.contextTokens.toLocaleString()} always-on tokens · {report.model}
              </p>
            </div>
          </div>
          {report.strengths.length > 0 && (
            <ul className="analyst-strengths">
              {report.strengths.map((s, i) => <li key={i}>✓ {s}</li>)}
            </ul>
          )}
          {report.findings.length === 0 && <p className="muted">No problems found.</p>}
          {report.findings.map((f, fi) => (
            <div key={fi} className="analyst-finding">
              <div className="analyst-finding-head">
                <span className={`badge sev-${f.severity}`}>{f.severity}</span>
                {f.stage && <span className="badge">{stageTitle(f.stage)}</span>}
                <span className="analyst-finding-title">{f.title}</span>
              </div>
              {f.evidence && <p className="analyst-finding-evidence"><span className="muted">Evidence</span> {f.evidence}</p>}
              {f.recommendation && <p className="analyst-finding-rec"><span className="muted">Do</span> {f.recommendation}</p>}
              {f.actions.length > 0 && (
                <div className="assistant-plan">
                  {f.actions.map((a, ai) => (
                    <ActionStep
                      key={ai}
                      a={a}
                      done={done.includes(`${fi}:${ai}`)}
                      stale={false}
                      handlers={handlers}
                      onDone={() => { setDone((d) => [...d, `${fi}:${ai}`]); onChanged(); }}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
