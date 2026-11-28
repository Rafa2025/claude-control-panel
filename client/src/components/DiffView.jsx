import React from 'react';

// Simple line diff (LCS) for the save-confirmation view.
function lineDiff(a, b) {
  const A = a.split('\n');
  const B = b.split('\n');
  const dp = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--)
    for (let j = B.length - 1; j >= 0; j--)
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { out.push({ t: ' ', line: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: '-', line: A[i] }); i++; }
    else { out.push({ t: '+', line: B[j] }); j++; }
  }
  while (i < A.length) out.push({ t: '-', line: A[i++] });
  while (j < B.length) out.push({ t: '+', line: B[j++] });
  return out;
}

export default function DiffView({ original, edited }) {
  const diff = lineDiff(original, edited).filter((d, idx, arr) => {
    if (d.t !== ' ') return true;
    // keep 2 lines of context around changes
    return arr.slice(Math.max(0, idx - 2), idx + 3).some((x) => x.t !== ' ');
  });
  if (!diff.some((d) => d.t !== ' ')) return <p className="muted">No changes.</p>;
  return (
    <pre className="diff">
      {diff.map((d, i) => (
        <div key={i} className={d.t === '+' ? 'diff-add' : d.t === '-' ? 'diff-del' : 'diff-ctx'}>
          {d.t} {d.line}
        </div>
      ))}
    </pre>
  );
}
