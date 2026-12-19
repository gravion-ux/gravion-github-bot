'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const bot = require('../src/bot');
const { mergeConfig } = require('../src/config');

function fakeGithub(existingComments = []) {
  const calls = { comments: [], labels: [] };
  const github = {
    paginate: async (fn, args) => fn(args),
    rest: {
      issues: {
        listComments: async () => existingComments.map((body) => ({ body })),
        createComment: async (args) => { calls.comments.push(args); },
        listLabelsForRepo: async () => [{ name: 'bug' }, { name: 'enhancement' }],
        addLabels: async (args) => { calls.labels.push(args); },
        listForRepo: async () => [],
      },
      search: { issuesAndPullRequests: async () => ({ data: { total_count: 1, items: [] } }) },
      pulls: { get: async () => ({ data: { additions: 30, deletions: 10 } }), list: async () => [] },
    },
  };
  return { github, calls };
}
const core = { info() {}, warning() {} };
const context = (eventName, payload) => ({ eventName, payload, repo: { owner: 'gravion-ux', repo: 'demo' } });
const config = mergeConfig({ features: { aiIssueTriage: false, aiPullRequestReview: false, ciDiagnosis: false } });

test('owner and bots are skipped, normal contributors are not', () => {
  assert.equal(bot.shouldSkip('gravion-ux', false), true);
  assert.equal(bot.shouldSkip('gravion-ux', true), false);
  assert.equal(bot.shouldSkip('dependabot[bot]', true), true);
  assert.equal(bot.shouldSkip('some-contributor', false), false);
});

test('owner skip uses the installed repository owner, not only Gravion', async () => {
  assert.equal(bot.shouldSkip('demo-owner', false, 'demo-owner'), true);
  assert.equal(bot.shouldSkip('demo-owner', true, 'demo-owner'), false);
  assert.equal(bot.shouldSkip('gravion-ux', false, 'demo-owner'), false);
});

test('keyword labels and deterministic size labels are stable', () => {
  assert.deepEqual(bot.labelSuggestions('Crash on startup', 'error trace'), ['bug']);
  assert.ok(bot.labelSuggestions('Feature request', 'add support for x').includes('enhancement'));
  assert.equal(bot.sizeLabel(5, 5).name, 'size/XS');
  assert.equal(bot.sizeLabel(60, 40).name, 'size/S');
  assert.equal(bot.sizeLabel(300, 200).name, 'size/M');
  assert.equal(bot.sizeLabel(900, 100).name, 'size/L');
  assert.equal(bot.sizeLabel(2000, 0).name, 'size/XL');
});

test('issue opened applies only existing labels and posts one welcome', async () => {
  const { github, calls } = fakeGithub();
  const out = await bot.run({ github, core, context: context('issues', {
    action: 'opened', issue: { number: 1, title: 'Bug: crash', body: 'error trace', user: { login: 'alice' } },
  }) }, { config, env: {} });
  assert.equal(out, 'issue');
  assert.deepEqual(calls.labels[0].labels, ['bug']);
  assert.equal(calls.comments.length, 1);
});

test('duplicate welcome is never posted twice', async () => {
  const { github, calls } = fakeGithub([bot.MARKERS.welcomePr + ' already here']);
  await bot.run({ github, core, context: context('pull_request_target', {
    action: 'opened', pull_request: { number: 2, user: { login: 'alice' }, additions: 10, deletions: 2 },
  }) }, { config, env: {} });
  assert.equal(calls.comments.length, 0);
});

test('owner PR is skipped by default', async () => {
  const { github, calls } = fakeGithub();
  const out = await bot.run({ github, core, context: context('pull_request_target', {
    action: 'opened', pull_request: { number: 3, user: { login: 'gravion-ux' } },
  }) }, { config, env: {} });
  assert.equal(out, 'skipped-pr');
  assert.equal(calls.comments.length, 0);
});

test('merged PR gets thanks, unmerged close does not', async () => {
  const a = fakeGithub();
  assert.equal(await bot.run({ github: a.github, core, context: context('pull_request', {
    action: 'closed', pull_request: { number: 4, merged: true, user: { login: 'alice' } },
  }) }, { config, env: {} }), 'pr-merged');
  assert.equal(a.calls.comments.length, 1);
  const b = fakeGithub();
  assert.equal(await bot.run({ github: b.github, core, context: context('pull_request', {
    action: 'closed', pull_request: { number: 5, merged: false, user: { login: 'alice' } },
  }) }, { config, env: {} }), 'pr-closed-unmerged');
  assert.equal(b.calls.comments.length, 0);
});

test('sweep applies size label and stale reminders are bounded', async () => {
  const { github, calls } = fakeGithub();
  github.rest.pulls.list = async () => ([{ number: 20, state: 'open', merged_at: null, user: { login: 'alice' }, labels: [] }]);
  github.rest.issues.createLabel = async () => {};
  github.rest.issues.listForRepo = async () => ([
    { number: 21, updated_at: '2026-10-01T00:00:00Z', user: { login: 'bob' } },
    { number: 22, updated_at: '2026-12-19T00:00:00Z', user: { login: 'carol' } },
    { number: 23, updated_at: '2026-10-01T00:00:00Z', user: { login: 'gravion-ux' } },
  ]);
  const out = await bot.run({ github, core, context: context('workflow_dispatch', {}) }, { config, env: {} });
  assert.equal(out, 'sweep');
  assert.ok(calls.labels.some((labelCall) => labelCall.labels.includes('size/S')));
  const stale = calls.comments.filter((comment) => comment.body.includes('gravion-bot:stale:'));
  assert.deepEqual(stale.map((comment) => comment.issue_number), [21]);
});

test('security issues always receive a private disclosure reminder', () => {
  assert.equal(bot.isSecurityIssue('Auth bypass vulnerability', ''), true);
  const body = bot.welcomeIssueBody('alice', ['security'], 'gravion-ux/x', { security: true });
  assert.ok(body.includes('security/advisories/new'));
  assert.ok(body.includes('do not post exploit details'));
});

test('size labels are recalculated when a pull request receives new commits', async () => {
  const { github, calls } = fakeGithub();
  github.rest.issues.createLabel = async () => {};
  const out = await bot.run({ github, core, context: context('pull_request_target', {
    action: 'synchronize', pull_request: { number: 44, user: { login: 'alice' }, labels: [] },
  }) }, { config, env: {} });
  assert.equal(out, 'pr-updated');
  assert.ok(calls.labels.some((call) => call.labels.includes('size/S')));
});


test('issue and merge comments neutralize untrusted titles', () => {
  const issueBody = bot.welcomeIssueBody('alice', [], 'gravion-ux/x', {
    similar: [{ number: 7, title: '@everyone <script>alert(1)</script> <!-- marker -->' }],
  });
  const mergedBody = bot.mergedBody('alice', 'gravion-ux/x', [
    { number: 8, title: '@all <img src=x onerror=alert(1)>' },
  ]);
  for (const body of [issueBody, mergedBody]) {
    assert.ok(!body.includes('@everyone'));
    assert.ok(!body.includes('@all'));
    assert.ok(!body.includes('<script>'));
    assert.ok(!body.includes('<img'));
    assert.ok(!body.includes('<!-- marker -->'));
  }
});
