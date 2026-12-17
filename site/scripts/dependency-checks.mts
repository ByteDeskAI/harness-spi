export interface ExpectedPullRequest {
  readonly base: string;
  readonly head: string;
  readonly repository: string;
  readonly branch: string;
}

export type DependencyDecision = 'wait' | 'blocked' | 'merge';

// The GitHub CLI response is untrusted. Validate each field before using it.
function isObject(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

const pending = new Set(['QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED', 'PENDING']);
const resolvedReviews = new Set(['APPROVED', 'COMMENTED', 'DISMISSED']);

export function dependencyDecision(input: unknown, expected: ExpectedPullRequest): DependencyDecision {
  if (!isObject(input) || input.state !== 'OPEN' || input.isDraft !== false || input.isCrossRepository !== false ||
      !isObject(input.headRepository) || input.headRepository.nameWithOwner !== expected.repository ||
      input.baseRefName !== 'main' || input.baseRefOid !== expected.base ||
      input.headRefName !== expected.branch || input.headRefOid !== expected.head) return 'blocked';

  if ((input.reviewDecision !== '' && input.reviewDecision !== 'APPROVED') ||
      !isList(input.reviewRequests) || input.reviewRequests.length !== 0 ||
      !isList(input.latestReviews) || !input.latestReviews.every(review =>
        isObject(review) && typeof review.state === 'string' && resolvedReviews.has(review.state))) return 'blocked';

  if (!isList(input.statusCheckRollup)) return 'blocked';
  const required = new Set(['ci/test', 'deploy-site/build', 'Plugin Forge check/check']);
  let waiting = false;
  for (const check of input.statusCheckRollup) {
    if (!isObject(check)) return 'blocked';
    if (check.__typename === 'StatusContext') {
      if (typeof check.context !== 'string' || !check.context) return 'blocked';
      if (check.state === 'PENDING') waiting = true;
      else if (check.state !== 'SUCCESS') return 'blocked';
      continue;
    }
    if (check.__typename !== 'CheckRun' || typeof check.workflowName !== 'string' || !check.workflowName ||
        typeof check.name !== 'string' || !check.name || typeof check.status !== 'string') return 'blocked';
    if (pending.has(check.status)) {
      waiting = true;
      continue;
    }
    if (check.status !== 'COMPLETED') return 'blocked';
    const job = check.workflowName + '/' + check.name;
    if (check.conclusion === 'SUCCESS') required.delete(job);
    else if (job !== 'deploy-site/deploy' || check.conclusion !== 'SKIPPED') return 'blocked';
  }
  const state = input.mergeStateStatus;
  if (state === 'UNKNOWN') return 'wait';
  if ((state === 'CLEAN' || state === 'UNSTABLE' || state === 'BLOCKED') &&
      (waiting || required.size > 0)) return 'wait';
  return state === 'CLEAN' ? 'merge' : 'blocked';
}
