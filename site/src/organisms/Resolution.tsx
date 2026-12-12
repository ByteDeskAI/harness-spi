import { useState, type ReactElement } from 'react';
import { fixtures } from 'virtual:voice-examples';

const tiers = ['Injected', 'Environment', 'Workspace', 'User', 'Priority', 'Fallback'] as const;
const labels = [
  'In-memory test double',
  'Process override',
  'Project preference',
  'Saved preference',
  'Highest available priority',
  'Caller-supplied behavior',
] as const;

export function Resolution(): ReactElement {
  const choices = fixtures[0]?.samples;
  if (!choices?.length) throw new Error('Missing routing fixtures');
  const [preferences, setPreferences] = useState(['', '', 'executive-bluf', 'asd-ste100']);
  const [off, setOff] = useState<string[]>([]);
  const available = choices.filter((item) => !off.includes(item.id)).sort((a, b) => b.priority - a.priority);
  const candidates = [...preferences, available[0]?.id ?? '', 'Local fallback'];
  const winner = candidates.findIndex((id, i) =>
    i === 0 ? Boolean(id) : i === 5 || available.some((v) => v.id === id),
  );
  return (
    <section className="tool">
      <h2>Trace singleton resolution</h2>
      <p>
        This simulation assumes compatible versions and features. Change a preference or take a provider
        offline. The first eligible choice wins. Injected code runs in memory, independently of descriptor
        health.
      </p>
      <div className="route-stack">
        {tiers.map((tier, i) => {
          const value = candidates[i];
          const skipped = Boolean(value) && i < winner;
          return (
            <div key={tier} data-active={i === winner}>
              <span className="step">{i + 1}</span>
              <div>
                <strong>{tier}</strong>
                <small>{labels[i]}</small>
              </div>
              {i < 4 ? (
                <select
                  aria-label={tier}
                  value={value}
                  onChange={(e) => setPreferences(preferences.map((v, n) => (n === i ? e.target.value : v)))}
                >
                  <option value="">No preference</option>
                  {i === 0 ? (
                    <option>Test double</option>
                  ) : (
                    choices.map((s) => <option key={s.id}>{s.id}</option>)
                  )}
                </select>
              ) : (
                <code>{value || 'None available'}</code>
              )}
              <span>
                {i === winner ? 'Selected' : skipped ? 'Offline' : i > winner ? 'Unused' : 'Skipped'}
              </span>
            </div>
          );
        })}
      </div>
      <p role="status">
        Winner · <strong>{candidates[winner]}</strong> via {tiers[winner]}
      </p>
      <fieldset>
        <legend>Available registrations</legend>
        <div className="pick-list">
          {choices.map((s) => (
            <label className="pick" key={s.id}>
              <input
                type="checkbox"
                checked={!off.includes(s.id)}
                onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== s.id) : [...off, s.id])}
              />
              {s.standard} · {s.priority}
            </label>
          ))}
        </div>
      </fieldset>
      <a href="/docs/getting-started/resolution">Reproduce a selection with explain →</a>
    </section>
  );
}
