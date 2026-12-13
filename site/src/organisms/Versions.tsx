import { useState, type ReactElement } from 'react';
import { CommandExample } from '@helms-ai/ui';
import { mcpExample } from '../mcpExample';
import {
  contractVersionMatchesChannel,
  isValidSemver,
  isValidSemverRange,
  satisfiesSemver,
} from '../../../lib/semver.mts';
import { contracts } from '../atlas/catalog';

export function Versions(): ReactElement {
  const [id, setId] = useState('voice-profile@0.1');
  const [version, setVersion] = useState('0.1.0');
  const [range, setRange] = useState('^0.1.0');
  const valid = isValidSemver(version) && Boolean(range.trim()) && isValidSemverRange(range);
  const epoch = contractVersionMatchesChannel(id, version);
  const matches = valid && satisfiesSemver(version, range);
  return (
    <section className="tool">
      <h2>Check version compatibility</h2>
      <p>
        Use the Harness SPI SemVer implementation to check a hypothetical provider revision. Both the contract
        channel and the consumer range must match. Health and feature checks are separate.
      </p>
      <div className="policy">
        <label>
          <span className="label">Channel</span>
          <select
            value={id}
            onChange={(e) => {
              const item = contracts.find((c) => c.id === e.target.value);
              if (item) {
                setId(item.id);
                setVersion(item.version);
                setRange('^' + item.version);
              }
            }}
          >
            {contracts.map((item) => (
              <option key={item.id}>{item.id}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Provider version</span>
          <input maxLength={100} value={version} onChange={(e) => setVersion(e.target.value)} />
        </label>
        <label>
          <span className="label">Consumer range</span>
          <input maxLength={120} value={range} onChange={(e) => setRange(e.target.value)} />
        </label>
      </div>
      <div role="status">
        {valid ? (
          <>
            <h3>{epoch && matches ? 'Compatible' : 'Incompatible'}</h3>
            <p>
              Channel {epoch ? 'matches' : 'mismatch'} · Range {matches ? 'matches' : 'mismatch'}
            </p>
          </>
        ) : (
          <p>Enter a valid exact version and a SemVer range.</p>
        )}
      </div>
      {valid && (
        <CommandExample
          label="Check version compatibility"
          harnessPrompt={`Use Harness SPI to check whether provider version ${version} matches channel ${id} and satisfies the range ${range}. Show both results.`}
          mcp={mcpExample('spi_semver_check', { channel: id, version, range })}
          command={`node scripts/harness-spi.mts semver check '${version}' '${range.replaceAll(
            "'",
            "'\\''",
          )}' --channel ${id} --json`}
        />
      )}
      <div className="link-list">
        <a href="/docs/reference/rfc-0002">Versioning rules →</a>
        <a href={'/registry/' + id}>See this contract →</a>
      </div>
    </section>
  );
}
