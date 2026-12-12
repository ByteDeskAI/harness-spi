import { useState, type ReactElement } from 'react';
import { Icon } from '../atoms/Icon';

const decisions = ['allow', 'ask', 'deny', 'error', 'disabled'] as const;
type Decision = (typeof decisions)[number];
function parse(value: string): Decision {
  const choice = decisions.find((d) => d === value);
  if (!choice) throw new Error('Invalid policy choice');
  return choice;
}
export function Policy(): ReactElement {
  const [choices, setChoices] = useState<readonly Decision[]>(['allow', 'ask', 'allow']);
  const stop = choices.findIndex((d) => d === 'error' || d === 'deny');
  const verdict = stop >= 0 ? 'deny' : choices.includes('ask') ? 'ask' : 'allow';
  const empty = choices.every((d) => d === 'disabled');
  return (
    <section className="tool">
      <h2>Step through a policy decision</h2>
      <p>
        Simulate the sequential <code>fail-fast-deny</code> strategy for{' '}
        <a href="/registry/policy-guard@1">policy-guard@1</a>. A denial stops the chain. A stage error also
        denies under this contract’s fail-closed setting.
      </p>
      <div className="policy">
        {choices.map((decision, i) => (
          <label key={i} data-skipped={stop >= 0 && i > stop}>
            <span className="label">Stage {i + 1}</span>
            <select
              aria-label={'Stage ' + (i + 1)}
              value={decision}
              onChange={(e) => setChoices(choices.map((d, n) => (i === n ? parse(e.target.value) : d)))}
            >
              {decisions.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <small>
              {decision === 'disabled'
                ? 'Disabled'
                : stop >= 0 && i > stop
                ? 'Skipped'
                : stop === i
                ? 'Stops here'
                : 'Continue'}
            </small>
          </label>
        ))}
        <Icon name="arrow" />
        <output className="verdict">
          <span className="label">Verdict</span>
          {verdict}
        </output>
      </div>
      <button
        type="button"
        className="pick"
        onClick={() => setChoices(empty ? ['allow', 'ask', 'allow'] : ['disabled', 'disabled', 'disabled'])}
      >
        {empty ? 'Restore stages' : 'Disable all stages'}
      </button>
      <p role="status">
        {empty
          ? 'An empty chain can return allow. Require the expected stages before using this decision.'
          : verdict === 'ask'
          ? 'The caller must request a decision before proceeding.'
          : verdict === 'deny'
          ? 'The caller must block the action.'
          : 'All executed stages allowed the action. Check for missing mandatory stages.'}
      </p>
      <a href="/docs/workflows/security">Understand enforcement limits →</a>
    </section>
  );
}
