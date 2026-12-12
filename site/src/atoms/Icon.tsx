import type { ReactElement } from 'react';

const symbols = {
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  corner: 'M5 19 19 5M6 5h13v13',
  code: 'M7 6 1 12l6 6m10-12 6 6-6 6M14 3l-4 18',
  terminal: 'M3 5l7 7-7 7m10-1h8',
  library: 'M3 4v16m4-16v16m4-16v16m4-15 5 14',
  layers: 'm2 7 10-5 10 5-10 5L2 7zm0 5 10 5 10-5M2 17l10 5 10-5',
  box: 'm12 1 10 5.5v11L12 23 2 17.5v-11L12 1zm0 11 10-5.5M12 12 2 6.5M12 12v11M7 4l10 5.5',
  book: 'M12 6C9 4 6 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-4-1-7 0-10 2v15',
  path: 'M5 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6zm14 14a3 3 0 1 0 0-6 3 3 0 1 0 0 6zM5 8v4a7 7 0 0 0 7 7h4m-4-7h1a6 6 0 0 0 6-6V3m-3 3 3-3 3 3',
  run: 'M6 3v18l15-9z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  graph:
    'M9 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0zM1 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0zm16 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0zM5.5 15 10 8m4 0 4.5 7M7 18h10',
  check: 'M3 12l6 6L21 5',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0zm-2 5.5 5 5',
  shield: 'M12 2l9 4v5q-1 8-9 11-8-3-9-11V6l9-4zm-4 9 3 3 5-5',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  moon: 'M21 13a9 9 0 1 1-10-10 8 8 0 0 0 10 10z',
  git: 'M5 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6zm0 14a3 3 0 1 0 0-6 3 3 0 1 0 0 6zm14-12a3 3 0 1 0 0-6 3 3 0 1 0 0 6zM5 8v8m14-6c0 6-9 3-11 8',
};
export type IconName = keyof typeof symbols;
interface IconProps {
  name: IconName;
  size?: number;
}
export function Icon({ name, size = 20 }: IconProps): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={symbols[name]} />
    </svg>
  );
}
