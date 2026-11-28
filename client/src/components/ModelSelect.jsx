import React from 'react';

// CLI aliases — the claude CLI resolves each to the current model of that tier.
export const MODELS = [
  { value: 'haiku', label: 'Haiku', hint: 'fast & cheap' },
  { value: 'sonnet', label: 'Sonnet', hint: 'balanced' },
  { value: 'opus', label: 'Opus', hint: 'most capable' },
];

export default function ModelSelect({ value, onChange, disabled }) {
  const current = MODELS.find((m) => m.value === value);
  return (
    <span className="model-select-wrap" title={`Model for this AI call: ${current?.label} (${current?.hint}). Larger models spend more quota.`}>
      <select
        className="model-select"
        aria-label="Model"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      >
        {MODELS.map((m) => (
          <option key={m.value} value={m.value} title={m.hint}>{m.label}</option>
        ))}
      </select>
    </span>
  );
}
