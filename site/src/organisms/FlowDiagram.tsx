import { useId, useState, type ReactElement } from 'react';
import { Icon } from '../atoms/Icon';

const modes = {
  Singleton: 'One selected provider handles the request.',
  Collection: 'Each provider contributes a separate result.',
  Pipeline: 'Stages run in order. A denial can stop the chain.',
};
type Mode = keyof typeof modes;
const sequence: readonly Mode[] = ['Singleton', 'Collection', 'Pipeline'];
const branches = [
  'M282 176 L427 92 Q437 86 450 86 H505',
  'M282 180 H505',
  'M282 184 L427 268 Q437 274 450 274 H505',
];
interface TraceProps {
  d: string;
  active: boolean;
}
function Trace({ d, active }: TraceProps): ReactElement {
  return (
    <g className={active ? 'wire active' : 'wire'}>
      <path d={d} strokeWidth="7" opacity=".12" />
      <path d={d} strokeWidth="1.7" strokeDasharray={active ? undefined : '5 5'} />
    </g>
  );
}

interface SocketProps {
  x: number;
  y: number;
  label: string;
  live: boolean;
  source?: boolean;
}
function Socket({ x, y, label, live, source }: SocketProps): ReactElement {
  return (
    <g
      transform={`translate(${x} ${y})`}
      className={source ? 'source socket' : live ? 'socket on' : 'socket'}
    >
      <path className="foot" d="M-47 3 0-23 47 3 47 12 0 38-47 12Z" />
      <path className="lid" d="M-47 3 0-23 47 3 0 29Z" />
      <path className="core" d="M-38-7 0-28 38-7V4L0 25-38 4Z" />
      <path className="lid" d="M-38-7 0-28 38-7 0 14Z" />
      <path d="M-30 3l10 5m4 2 3 1" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <g transform="matrix(1 .53 -1 .53 0 -20)">
        <Icon name={source ? 'code' : 'box'} size={25} />
      </g>
      <text x={source ? 0 : 59} y={source ? 65 : 4} textAnchor={source ? 'middle' : 'start'}>
        {label}
      </text>
    </g>
  );
}

export function FlowDiagram(): ReactElement {
  const [mode, setMode] = useState<Mode>('Singleton');
  const [showRoute, setShowRoute] = useState(false);
  const id = useId();
  const grid = id + 'grid',
    face = id + 'face',
    edge = id + 'edge',
    halo = id + 'halo';
  const pipeline = mode === 'Pipeline';
  return (
    <figure className="flow">
      <svg
        className="flow-map"
        viewBox="0 0 650 354"
        role="img"
        aria-label={`Consumer through Harness SPI to providers. ${modes[mode]}`}
      >
        <defs>
          <pattern id={grid} width="64" height="36" patternUnits="userSpaceOnUse">
            <path
              d="M0 0L64 36M0 36 64 0"
              stroke="var(--line-300)"
              opacity=".27"
              fill="none"
              strokeWidth=".8"
            />
            <circle cx="32" cy="18" r="1.35" fill="var(--line-300)" opacity=".5" />
          </pattern>
          <radialGradient id={halo}>
            <stop stopColor="var(--accent)" stopOpacity=".32" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={face} x2=".95" y2=".6">
            <stop stopColor="var(--info)" />
            <stop offset=".7" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--accent-hover)" />
          </linearGradient>
          <linearGradient id={edge}>
            <stop stopColor="var(--accent)" />
            <stop offset=".5" stopColor="var(--accent-soft)" />
            <stop offset=".51" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--accent-hover)" />
          </linearGradient>
        </defs>
        <rect width="650" height="354" fill={`url(#${grid})`} className="grid-plane" />
        <ellipse cx="287" cy="166" rx="226" ry="164" fill={`url(#${halo})`} />
        <Trace active d="M76 180 H274" />
        {branches.map((d, i) => (
          <Trace key={d} active={pipeline ? i === 0 : mode === 'Collection' || i === 1} d={d} />
        ))}
        {pipeline && <Trace active d="M505 86 V274" />}
        {showRoute && (
          <g key={mode} className="flow-signal">
            <circle r="6" className="signal-input" />
            {mode !== 'Singleton' && <circle r="6" className="signal-upper" />}
            {!pipeline && <circle r="6" className="signal-middle" />}
            {mode === 'Collection' && <circle r="6" className="signal-lower" />}
            {pipeline && <circle r="6" className="signal-chain" />}
          </g>
        )}
        <Socket x={76} y={180} label="Consumer" live source />
        {['A', 'B', 'C'].map((name, i) => (
          <Socket
            key={name}
            x={505}
            y={86 + i * 94}
            label={'Provider ' + name}
            live={mode !== 'Singleton' || i === 1}
          />
        ))}
        <g transform="translate(282 143)" strokeLinejoin="round">
          {[54, 36, 18, 0].map((y, i) => (
            <g key={y} transform={`translate(0 ${y})`}>
              <path
                d="M-91 0 0-51 91 0V11L0 62-91 11Z"
                fill={`url(#${edge})`}
                stroke="var(--accent-text)"
                strokeWidth="1.2"
              />
              <path
                d="M-91 0 0-51 91 0 0 51Z"
                stroke={i === 3 ? 'var(--on-accent)' : 'var(--info)'}
                fill={i === 3 ? `url(#${face})` : 'var(--accent-soft)'}
                strokeWidth="1.5"
              />
              <path
                d="M-78 0 0-43 78 0 0 43Z"
                fill="none"
                stroke="var(--on-accent)"
                opacity=".36"
                strokeDasharray={i === 3 ? '' : '3 4'}
              />
              <path
                stroke="var(--on-accent)"
                strokeWidth="2.8"
                strokeLinecap="round"
                d="M-79 12l13 7m6 3 3 1.5m-32-18 0 1"
              />
            </g>
          ))}
          <path
            d="M0-27 32-10 0 7-32-10ZM-32-1 0 16 32-1V5L0 22-32 5ZM-32 9 0 26 32 9V15L0 32-32 15Z"
            fill="var(--on-accent)"
          />
          <text textAnchor="middle" y="145" className="hub-label">
            Harness SPI
          </text>
        </g>
      </svg>
      <figcaption>
        <div role="group" aria-label="Routing model" className="segmented">
          {sequence.map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={name === mode}
              onClick={() => {
                setMode(name);
                setShowRoute(true);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <p aria-live="polite">{modes[mode]}</p>
      </figcaption>
    </figure>
  );
}
