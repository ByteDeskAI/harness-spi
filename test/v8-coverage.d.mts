// The V8 merger ships JavaScript without declarations. Restrict it to profiles
// validated against Node's inspector protocol by the test runner.
declare module '@bcoe/v8-coverage' {
  import type { Profiler } from 'node:inspector';
  export function mergeScriptCovs(profiles: Profiler.ScriptCoverage[]): Profiler.ScriptCoverage | undefined;
}
