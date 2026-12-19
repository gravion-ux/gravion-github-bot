'use strict';
const test = require('node:test');
const assert = require('node:assert');
const bot = require('../src/bot');

test('owner and bots are skipped, contributors are not', () => {
  assert.equal(bot.shouldSkip('gravion-ux', false), true);
  assert.equal(bot.shouldSkip('gravion-ux', true), false);
  assert.equal(bot.shouldSkip('dependabot[bot]', true), true);
  assert.equal(bot.shouldSkip('some-contributor', false), false);
});

test('label suggestions from issue text', () => {
  assert.deepEqual(bot.labelSuggestions('Crash on startup', 'error trace'), ['bug']);
  assert.ok(bot.labelSuggestions('Feature request', 'add support for x').includes('enhancement'));
  assert.deepEqual(bot.labelSuggestions('Hello', 'nice project'), []);
});

test('messages carry dedupe markers and honest bot identity', () => {
  assert.ok(bot.welcomePrBody('alice', true, 'gravion-ux/x').includes(bot.MARKERS.welcomePr));
  assert.ok(bot.welcomePrBody('alice', true, 'gravion-ux/x').includes('first contribution'));
  assert.ok(bot.welcomeIssueBody('alice', ['bug'], 'gravion-ux/x').includes('`bug`'));
  assert.ok(bot.mergedBody('alice', 'gravion-ux/x').includes(bot.MARKERS.merged));
  assert.ok(bot.ciBody('abcdef123456', 'success', '').includes('abcdef1'));
});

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
      },
      search: { issuesAndPullRequests: async () => ({ data: { total_count: 1 } }) },
    },
  };
  return { github, calls };
}
const core = { info: () => {} };
const ctx = (eventName, payload) => ({ eventName, payload, repo: { owner: 'gravion-ux', repo: 'demo' } });

test('issue opened: labels applied only if they exist, one welcome', async () => {
  const { github, calls } = fakeGithub();
  const out = await bot.run({ github, core, context: ctx('issues', {
    action: 'opened',
    issue: { number: 1, title: 'Bug: crash', body: 'security error', user: { login: 'alice' } },
  }) });
  assert.equal(out, 'issue');
  assert.deepEqual(calls.labels[0].labels, ['bug']); // security label does not exist in repo
  assert.equal(calls.comments.length, 1);
});

test('duplicate welcome is never posted twice', async () => {
  const { github, calls } = fakeGithub([bot.MARKERS.welcomePr + ' already here']);
  await bot.run({ github, core, context: ctx('pull_request_target', {
    action: 'opened',
    pull_request: { number: 2, user: { login: 'alice' } },
  }) });
  assert.equal(calls.comments.length, 0);
});

test('owner PR is skipped by default', async () => {
  const { github, calls } = fakeGithub();
  const out = await bot.run({ github, core, context: ctx('pull_request_target', {
    action: 'opened',
    pull_request: { number: 3, user: { login: 'gravion-ux' } },
  }) });
  assert.equal(out, 'skipped-pr');
  assert.equal(calls.comments.length, 0);
});

test('merged PR gets thanks, unmerged close does not', async () => {
  const a = fakeGithub();
  assert.equal(await bot.run({ github: a.github, core, context: ctx('pull_request', {
    action: 'closed', pull_request: { number: 4, merged: true, user: { login: 'alice' } },
  }) }), 'pr-merged');
  assert.equal(a.calls.comments.length, 1);
  const b = fakeGithub();
  assert.equal(await bot.run({ github: b.github, core, context: ctx('pull_request', {
    action: 'closed', pull_request: { number: 5, merged: false, user: { login: 'alice' } },
  }) }), 'pr-closed-unmerged');
  assert.equal(b.calls.comments.length, 0);
});

test('sweep greets open PRs and thanks merged ones, skips owner', async () => {
  const { github, calls } = fakeGithub();
  github.rest.pulls = { list: async () => ([
    { number: 10, state: 'open', merged_at: null, user: { login: 'alice' } },
    { number: 11, state: 'closed', merged_at: '2026-12-19T00:00:00Z', user: { login: 'bob' } },
    { number: 12, state: 'open', merged_at: null, user: { login: 'gravion-ux' } },
    { number: 13, state: 'closed', merged_at: null, user: { login: 'carol' } },
  ]) };
  const out = await bot.run({ github, core, context: ctx('workflow_dispatch', {}) });
  assert.equal(out, 'sweep');
  assert.deepEqual(calls.comments.map((c) => c.issue_number), [10, 11]);
});

test('size labels by changed lines', () => {
  assert.equal(bot.sizeLabel(5, 5).name, 'size/XS');
  assert.equal(bot.sizeLabel(60, 40).name, 'size/S');
  assert.equal(bot.sizeLabel(300, 200).name, 'size/M');
  assert.equal(bot.sizeLabel(900, 100).name, 'size/L');
  assert.equal(bot.sizeLabel(2000, 0).name, 'size/XL');
  assert.ok(bot.welcomePrBody('alice', false, 'gravion-ux/x', { name: 'size/S', total: 42 }).includes('size/S'));
});

test('security issue gets private disclosure pointer', () => {
  assert.equal(bot.isSecurityIssue('Auth bypass vulnerability', ''), true);
  assert.equal(bot.isSecurityIssue('Button colour', 'make it blue'), false);
  const body = bot.welcomeIssueBody('alice', ['security'], 'gravion-ux/x', { security: true });
  assert.ok(body.includes('security/advisories/new'));
  assert.ok(body.includes('do not post exploit details'));
});

test('similar issues and next-issue suggestions render', () => {
  const body = bot.welcomeIssueBody('alice', [], 'gravion-ux/x',
    { similar: [{ number: 7, title: 'Crash on upload' }] });
  assert.ok(body.includes('#7 Crash on upload'));
  assert.ok(body.includes('duplicates'));
  const merged = bot.mergedBody('alice', 'gravion-ux/x', [{ number: 9, title: 'Add tests' }]);
  assert.ok(merged.includes('#9 Add tests'));
});

test('stale detection and monthly bucket', () => {
  const now = new Date('2026-12-19T00:00:00Z');
  assert.equal(bot.isStale('2026-11-01T00:00:00Z', now), true);
  assert.equal(bot.isStale('2026-12-18T00:00:00Z', now), false);
  assert.equal(bot.staleBucket(now), '2026-12');
  assert.ok(bot.staleBody('alice', 'issue', 'gravion-ux/x').includes(bot.MARKERS.stale(bot.staleBucket(new Date()))));
});

test('sweep applies size label and nudges stale once', async () => {
  const { github, calls } = fakeGithub();
  github.rest.pulls = {
    list: async () => [{ number: 20, state: 'open', merged_at: null, user: { login: 'alice' }, labels: [] }],
    get: async () => ({ data: { additions: 30, deletions: 10 } }),
  };
  github.rest.issues.createLabel = async () => {};
  github.rest.issues.listForRepo = async () => ([
    { number: 21, updated_at: '2026-10-01T00:00:00Z', user: { login: 'bob' } },
    { number: 22, updated_at: '2026-12-19T00:00:00Z', user: { login: 'carol' } },
    { number: 23, updated_at: '2026-10-01T00:00:00Z', user: { login: 'gravion-ux' } },
  ]);
  const out = await bot.run({ github, core, context: ctx('workflow_dispatch', {}) });
  assert.equal(out, 'sweep');
  assert.ok(calls.labels.some((l) => l.labels.includes('size/S')));
  const stale = calls.comments.filter((c) => c.body.includes('gravion-bot:stale:'));
  assert.deepEqual(stale.map((c) => c.issue_number), [21]);
});
