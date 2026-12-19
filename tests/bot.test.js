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
