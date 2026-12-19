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

// ---- v2.1.0 regression coverage ----
const { triageIssue } = require('../src/triage');
const { reviewPullRequest, REVIEW_MARKER } = require('../src/review');
const { requestJson } = require('../src/ai');

function sweepGithub(prs) {
  const { github, calls } = fakeGithub();
  const api = { pullsList: 0, search: 0, nextIssues: 0, comments: 0 };
  github.rest.pulls.list = async () => { api.pullsList += 1; return prs; };
  github.rest.search.issuesAndPullRequests = async () => { api.search += 1; return { data: { total_count: 1, items: [] } }; };
  github.rest.issues.listForRepo = async () => { api.nextIssues += 1; return []; };
  github.rest.issues.createLabel = async () => {};
  const origCreate = github.rest.issues.createComment;
  github.rest.issues.createComment = async (a) => { api.comments += 1; return origCreate(a); };
  return { github, calls, api };
}
const openPr = { number: 30, state: 'open', merged_at: null, user: { login: 'alice' }, labels: [], additions: 5, deletions: 1 };
const mergedPr = { number: 31, state: 'closed', merged_at: '2026-12-19T00:00:00Z', user: { login: 'alice' }, labels: [] };
const cfg = (features) => mergeConfig({ features: { aiIssueTriage: false, aiPullRequestReview: false, ciDiagnosis: false, staleReminders: false, ...features } });

test('v2.1 PR opened, reopened and synchronize events are handled', async () => {
  for (const [action, expected] of [['opened', 'pr-opened'], ['reopened', 'pr-opened'], ['synchronize', 'pr-updated']]) {
    const { github, calls } = fakeGithub();
    github.rest.issues.createLabel = async () => {};
    const out = await bot.run({ github, core, context: context('pull_request_target', {
      action, pull_request: { number: 40, user: { login: 'alice' }, additions: 3, deletions: 1, labels: [] },
    }) }, { config, env: {} });
    assert.equal(out, expected, action);
    if (action === 'synchronize') assert.equal(calls.comments.length, 0);
    else assert.equal(calls.comments.length, 1, action);
  }
});

test('v2.1 sweep: disabled welcomes means no greeting, no thanks, no welcome API calls', async () => {
  const { github, calls, api } = sweepGithub([openPr, mergedPr]);
  await bot.run({ github, core, context: context('schedule', {}) }, { config: cfg({ welcomes: false, labels: true }), env: {} });
  assert.equal(calls.comments.length, 0);
  assert.equal(api.search, 0);
  assert.equal(api.nextIssues, 0);
  assert.ok(calls.labels.length >= 1); // labels still work
});

test('v2.1 sweep: disabled labels means no size label calls, welcomes still post', async () => {
  const { github, calls } = sweepGithub([openPr, mergedPr]);
  let labelListCalls = 0;
  const orig = github.rest.issues.listLabelsForRepo;
  github.rest.issues.listLabelsForRepo = async (...a) => { labelListCalls += 1; return orig(...a); };
  await bot.run({ github, core, context: context('schedule', {}) }, { config: cfg({ welcomes: true, labels: false }), env: {} });
  assert.equal(calls.labels.length, 0);
  assert.equal(labelListCalls, 0);
  assert.equal(calls.comments.length, 2); // welcome + merged thanks
});

test('v2.1 sweep: both welcomes and labels disabled skips PR listing entirely', async () => {
  const { github, calls, api } = sweepGithub([openPr, mergedPr]);
  await bot.run({ github, core, context: context('schedule', {}) }, { config: cfg({ welcomes: false, labels: false }), env: {} });
  assert.equal(api.pullsList, 0);
  assert.equal(calls.comments.length, 0);
  assert.equal(calls.labels.length, 0);
});

test('v2.1 merged thank-you respects disabled welcomes on closed event', async () => {
  const { github, calls } = fakeGithub();
  const out = await bot.run({ github, core, context: context('pull_request_target', {
    action: 'closed', pull_request: { number: 41, merged: true, user: { login: 'alice' } },
  }) }, { config: cfg({ welcomes: false }), env: {} });
  assert.equal(out, 'pr-merged-welcomes-disabled');
  assert.equal(calls.comments.length, 0);
});

test('v2.1 duplicate AI review is prevented before any provider call', async () => {
  let fetchCalls = 0;
  const originalFetch = global.fetch;
  global.fetch = async () => { fetchCalls += 1; throw new Error('must not be called'); };
  const github = { paginate: async (fn, args) => fn(args), rest: { pulls: {
    listReviews: async () => ({ data: [{ body: REVIEW_MARKER('sha123') + ' done' }] }),
    listFiles: async () => { throw new Error('must not list files'); },
    createReview: async () => { throw new Error('must not review'); },
  } } };
  try {
    const result = await reviewPullRequest({ github,
      context: { repo: { owner: 'o', repo: 'r' }, payload: { pull_request: { number: 9, head: { sha: 'sha123' } } } },
      env: { GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' },
      config: mergeConfig(), core });
    assert.equal(result.status, 'already-reviewed');
    assert.equal(fetchCalls, 0);
  } finally { global.fetch = originalFetch; }
});

test('v2.1 AI provider failure falls back to keyword triage', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500, headers: { get: () => null }, json: async () => ({}) });
  try {
    const out = await triageIssue({ issue: { title: 'Crash bug', body: 'error' }, availableLabels: [{ name: 'bug' }],
      env: { GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' }, core });
    assert.equal(out.source, 'keywords');
    assert.deepEqual(out.labels, ['bug']);
  } finally { global.fetch = originalFetch; }
});

test('v2.1 rate limit, timeout and invalid AI responses fail safely without leaking the key', async () => {
  const env = { GRAVION_AI_API_KEY: 'super-secret-key-value', GRAVION_AI_MODEL: 'm', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' };
  let calls = 0;
  await assert.rejects(requestJson({ system: 's', user: 'u', env, core,
    fetchImpl: async () => { calls += 1; return { ok: false, status: 429, headers: { get: () => '0' }, json: async () => ({}) }; } }),
    (e) => /rate limit/i.test(e.message) && !e.message.includes('super-secret'));
  assert.equal(calls, 2); // one bounded retry
  await assert.rejects(requestJson({ system: 's', user: 'u', env, core,
    fetchImpl: async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; } }),
    (e) => /timed out/i.test(e.message));
  await assert.rejects(requestJson({ system: 's', user: 'u', env, core,
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'not json{' } }] }) }) }),
    (e) => /invalid JSON/i.test(e.message));
  await assert.rejects(requestJson({ system: 's', user: 'u', env, core,
    fetchImpl: async () => ({ ok: true, json: async () => ({ unexpected: true }) }) }),
    (e) => /malformed/i.test(e.message));
});

test('v2.1 missing API credentials disable AI cleanly', async () => {
  assert.equal(await requestJson({ system: 's', user: 'u', env: {}, core }), null);
  const out = await triageIssue({ issue: { title: 'Docs typo', body: '' }, availableLabels: [{ name: 'documentation' }], env: {}, core });
  assert.equal(out.source, 'keywords');
});

test('v2.1 invalid configuration falls back to safe defaults', () => {
  const c = mergeConfig({ features: { welcomes: 'yes', labels: 0 }, limits: { maxSweepItems: -5 }, review: { minimumConfidence: 'high' } });
  assert.equal(c.features.welcomes, true);
  assert.equal(c.features.labels, true);
  assert.ok(c.limits.maxSweepItems > 0);
  assert.equal(mergeConfig(null).features.welcomes, true);
  assert.equal(mergeConfig('junk').limits.maxSweepItems, 20);
});

test('v2.1 GitHub API errors do not crash issue handling', async () => {
  const { github, calls } = fakeGithub();
  github.rest.issues.listLabelsForRepo = async () => { const e = new Error('API down'); e.status = 503; throw e; };
  const out = await bot.run({ github, core, context: context('issues', {
    action: 'opened', issue: { number: 50, title: 'Bug crash', body: 'error', user: { login: 'alice' } },
  }) }, { config, env: {} });
  assert.equal(out, 'issue');
  assert.equal(calls.comments.length, 1);
});

test('v2.1 bot accounts are excluded from PR events', async () => {
  const { github, calls } = fakeGithub();
  const out = await bot.run({ github, core, context: context('pull_request_target', {
    action: 'opened', pull_request: { number: 51, user: { login: 'dependabot[bot]' } },
  }) }, { config, env: {} });
  assert.equal(out, 'skipped-pr');
  assert.equal(calls.comments.length, 0);
});
