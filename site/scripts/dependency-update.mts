import { dependencyDecision } from './dependency-checks.mts';

type Command = (...args: string[]) => string;
export interface UpdateContext {
  readonly git: Command;
  readonly gh: Command;
  readonly repository: string;
  readonly summary: string;
  readonly pause: () => Promise<void>;
}

const branch = 'chore/sync-ryanhelms-deps';
const ref = 'refs/heads/' + branch;
const files = ['site/package.json', 'site/package-lock.json'];
const title = 'chore(deps): sync @helms-ai site packages';
const fields = [
  'state', 'isDraft', 'baseRefName', 'baseRefOid', 'headRefName', 'headRefOid', 'headRepository',
  'isCrossRepository', 'mergeStateStatus', 'reviewDecision', 'reviewRequests', 'latestReviews', 'statusCheckRollup',
].join(',');

// A repeated dispatch must preserve checks and approvals on an identical tree.
export async function reconcile({ git, gh, repository, summary, pause }: UpdateContext): Promise<void> {
  const base = git('rev-parse', 'HEAD');
  const previous = git('ls-remote', '--heads', 'origin', ref).replace(/\s.*$/, '');
  const open = gh('pr', 'list', '--state', 'open', '--base', 'main', '--head', branch,
    '--json', 'number,headRefOid,isCrossRepository,author,isDraft',
    '--jq', '.[] | select(.isCrossRepository == false) | if .author.is_bot and (.isDraft | not) then "\\(.number) \\(.headRefOid)" else "reserved" end');
  const match = /^(\d+) ([a-f0-9]{40})$/.exec(open);
  if (open && (!match || match[2] !== previous)) throw Error('Unexpected dependency PR or concurrent update.');

  git('add', '--', ...files);
  const staged = git('diff', '--cached', '--name-only').split('\n');
  if (staged.length !== files.length || !files.every(file => staged.includes(file))) {
    throw Error('Expected only the updated site manifest and lockfile.');
  }
  const tree = git('write-tree');
  let head = previous;
  if (previous) {
    git('fetch', '--no-tags', 'origin', ref);
    const changed = git('diff', '--name-only', base + '...' + previous);
    if (changed.split('\n').some(file => !files.includes(file))) throw Error('Unexpected dependency branch changes.');
  }
  if (!previous || git('rev-parse', previous + '^{tree}') !== tree) {
    if (previous && !match) throw Error('Refusing to replace a branch without its open PR.');
    git('commit', '-m', title, '-m', summary);
    head = git('rev-parse', 'HEAD');
    git('push', '--force-with-lease=' + ref + ':' + previous, 'origin', 'HEAD:' + ref);
  }

  const pr = match?.[1] ?? gh('pr', 'create', '--base', 'main', '--head', branch,
    '--title', title, '--body', 'Refresh the site manifest and lockfile. The PR checks verify the new dependencies.');
  const expected = { base, head, repository, branch };
  for (let attempt = 0; attempt < 40; attempt++) {
    const snapshot: unknown = JSON.parse(gh('pr', 'view', pr, '--json', fields));
    const decision = dependencyDecision(snapshot, expected);
    if (decision === 'blocked') throw Error('Dependency PR ' + pr + ' needs review. Check the head, base, reviews and CI.');
    if (decision === 'merge') {
      gh('pr', 'merge', pr, '--squash', '--delete-branch', '--match-head-commit', head);
      return;
    }
    await pause();
  }
  throw Error('Timed out waiting for checks on dependency PR ' + pr);
}
