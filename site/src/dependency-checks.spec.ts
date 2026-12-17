// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dependencyDecision, type ExpectedPullRequest } from '../scripts/dependency-checks.mts';

const expected: ExpectedPullRequest = {
  repository: 'Helms-AI/harness-spi',
  branch: 'chore/sync-ryanhelms-deps',
  base: 'a'.repeat(40),
  head: 'b'.repeat(40),
};

const test = { __typename: 'CheckRun', workflowName: 'ci', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' };
const build = { ...test, workflowName: 'deploy-site', name: 'build' };
const forge = { ...test, workflowName: 'Plugin Forge check', name: 'check' };
const deploy = { ...build, name: 'deploy', conclusion: 'SKIPPED' };

const ready = {
  state: 'OPEN', isDraft: false, isCrossRepository: false,
  headRepository: { nameWithOwner: expected.repository },
  headRefName: expected.branch, headRefOid: expected.head,
  baseRefName: 'main', baseRefOid: expected.base,
  mergeStateStatus: 'CLEAN', reviewDecision: '', reviewRequests: [], latestReviews: [],
  statusCheckRollup: [test, build, forge, deploy],
};

describe('dependency PR merge decision', () => {
  it('accepts a clean PR with green CI, a verified site build and Forge', () => {
    expect(dependencyDecision(ready, expected)).toBe('merge');
    expect(dependencyDecision({
      ...ready, reviewDecision: 'APPROVED',
      latestReviews: [{ state: 'APPROVED' }, { state: 'COMMENTED' }, { state: 'DISMISSED' }],
      statusCheckRollup: [test, build, forge],
    }, expected)).toBe('merge');
  });

  it.each([
    { state: 'CLOSED' }, { isDraft: true }, { isCrossRepository: true },
    { headRepository: null }, { headRepository: { nameWithOwner: 'fork/harness-spi' } },
    { headRefName: 'unrelated' }, { headRefOid: expected.base },
    { baseRefName: 'other' }, { baseRefOid: expected.head },
    { mergeStateStatus: 'BEHIND' }, { mergeStateStatus: 'DIRTY' }, { mergeStateStatus: 'BLOCKED' }, { mergeStateStatus: 'UNSTABLE' },
    { reviewDecision: 'REVIEW_REQUIRED' }, { reviewDecision: 'CHANGES_REQUESTED' },
    { reviewRequests: [{ login: 'reviewer' }] }, { latestReviews: [{ state: 'CHANGES_REQUESTED' }] },
    { latestReviews: [{ state: 'PENDING' }] },
  ])('blocks a stale, unrelated or unreviewed PR with %j', changes => {
    expect(dependencyDecision({ ...ready, ...changes }, expected)).toBe('blocked');
  });

  it.each([null, [], {}, { ...ready, reviewDecision: undefined }, { ...ready, latestReviews: {} },
    { ...ready, latestReviews: [null] }, { ...ready, reviewRequests: null }, { ...ready, statusCheckRollup: null },
  ])('rejects malformed review or check data', input => {
    expect(dependencyDecision(input, expected)).toBe('blocked');
  });

  it('waits for every required job from the named workflows and a clean merge state', () => {
    for (const missing of [test, build, forge]) {
      const checks = ready.statusCheckRollup.filter(check => check !== missing);
      checks.push({ ...missing, workflowName: 'unrelated' });
      expect(dependencyDecision({ ...ready, statusCheckRollup: checks }, expected)).toBe('wait');
    }
    expect(dependencyDecision({ ...ready, statusCheckRollup: [] }, expected)).toBe('wait');
    expect(dependencyDecision({ ...ready, mergeStateStatus: 'UNKNOWN' }, expected)).toBe('wait');
    for (const status of ['QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED', 'PENDING']) {
      const pending = { ...test, name: 'additional', status, conclusion: '' };
      expect(dependencyDecision({ ...ready, statusCheckRollup: [test, build, forge, pending] }, expected)).toBe('wait');
    }
  });

  it.each(['UNSTABLE', 'BLOCKED'])('waits through a temporary %s state while CI runs', mergeStateStatus => {
    const pending = { ...test, status: 'IN_PROGRESS', conclusion: '' };
    const pr = { ...ready, mergeStateStatus, statusCheckRollup: [pending, build, forge] };
    expect(dependencyDecision(pr, expected)).toBe('wait');
    expect(dependencyDecision({ ...pr, statusCheckRollup: [] }, expected)).toBe('wait');
    const failure = { ...build, conclusion: 'FAILURE' };
    expect(dependencyDecision({ ...pr, statusCheckRollup: [pending, failure] }, expected)).toBe('blocked');
  });

  it.each([
    null, {}, { __typename: 'StatusContext', state: 'SUCCESS' }, { ...test, status: null }, { ...test, __typename: 'Other' }, { ...test, name: null }, { ...test, workflowName: null },
    { ...test, status: 'UNKNOWN' }, { ...test, conclusion: 'FAILURE' }, { ...test, conclusion: 'CANCELLED' },
    { ...test, conclusion: 'SKIPPED' }, { ...deploy, workflowName: 'other' }, { ...deploy, name: 'other' },
  ])('rejects a bad check even if all required checks passed', check => {
    expect(dependencyDecision({ ...ready, statusCheckRollup: [...ready.statusCheckRollup, check] }, expected)).toBe('blocked');
  });

  it.each([['SUCCESS', 'merge'], ['PENDING', 'wait'], ['FAILURE', 'blocked']])(
    'honors legacy commit status %s', (state, decision) => {
      const status = { __typename: 'StatusContext', context: 'policy', state };
      expect(dependencyDecision({ ...ready, statusCheckRollup: [test, build, forge, status] }, expected)).toBe(decision);
    });
});
