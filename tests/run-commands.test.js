'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const bot = require('../src/bot');
const { mergeConfig } = require('../src/config');
const { parseJsonContent, getAiSettings, safeProviderError, retryAfterMs } = require('../src/ai');
const { triageIssue } = require('../src/triage');

function commentHarness({ body = '/gravion help', association = 'OWNER', login = 'gravion-ux', config } = {}) {
  const posted = [];
  const github = {
    paginate: async () => [],
    rest: {
      issues: {
        listComments: async () => ({ data: [] }),
        createComment: async (params) => { posted.push(params); return { data: {} }; },
        listForRepo: async () => ({ data: [] }),
      },
      pulls: { list: async () => ({ data: [] }) },
      repos: { getContent: async () => { const e = new Error('nf'); e.status = 404; throw e; } },
    },
  };
  const context = {
    repo: { owner: 'gravion-ux', repo: 'gravionbot' },
    eventName: 'issue_comment',
    payload: {
      action: 'created',
      comment: { body, author_association: association, user: { login } },
      issue: { number: 11 },
    },
  };
  return { github, context, posted, config: config || mergeConfig() };
}

test('run routes maintainer /gravion help to a posted comment', async () => {
  const h = commentHarness();
  const result = await bot.run({ github: h.github, context: h.context }, { config: h.config, env: {} });
  assert.equal(result, 'command-help');
  assert.equal(h.posted.length, 1);
  assert.ok(h.posted[0].body.includes('/gravion scan'));
});

test('run ignores slash commands from non-maintainers', async () => {
  const h = commentHarness({ body: '/gravion sweep', association: 'NONE', login: 'driveby' });
  const result = await bot.run({ github: h.github, context: h.context }, { config: h.config, env: {} });
  assert.equal(result, 'command-denied');
  assert.equal(h.posted.length, 0);
});

test('run respects features.commands=false', async () => {
  const h = commentHarness({ config: mergeConfig({ features: { commands: false } }) });
  const result = await bot.run({ github: h.github, context: h.context }, { config: h.config, env: {} });
  assert.equal(result, 'commands-disabled');
  assert.equal(h.posted.length, 0);
});

test('run dry-run command posts nothing', async () => {
  const h = commentHarness({ config: mergeConfig({ dryRun: true }) });
  const result = await bot.run({ github: h.github, context: h.context }, { config: h.config, env: {} });
  assert.equal(result, 'command-help');
  assert.equal(h.posted.length, 0);
});

test('run ignores ordinary comments', async () => {
  const h = commentHarness({ body: 'thanks for the fix!' });
  const result = await bot.run({ github: h.github, context: h.context }, { config: h.config, env: {} });
  assert.equal(result, 'command-none');
  assert.equal(h.posted.length, 0);
});

// --- AI helpers ---
test('parseJsonContent parses plain and fenced JSON', () => {
  assert.deepEqual(parseJsonContent('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonContent('```json\n{"a":2}\n```'), { a: 2 });
});
test('parseJsonContent rejects junk', () => {
  assert.throws(() => parseJsonContent('not json'));
  assert.throws(() => parseJsonContent(42));
});
test('getAiSettings disabled without key, model or secure URL', () => {
  assert.equal(getAiSettings({}).enabled, false);
  assert.equal(getAiSettings({ GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm' }).enabled, false);
  assert.equal(getAiSettings({
    GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm', GRAVION_AI_API_BASE_URL: 'http://example.com/v1',
  }).enabled, false);
});
test('getAiSettings enabled with https and clamps timeout/tokens', () => {
  const s = getAiSettings({
    GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm',
    GRAVION_AI_API_BASE_URL: 'https://api.example.com/v1/',
    GRAVION_AI_TIMEOUT_MS: '999999', GRAVION_AI_MAX_TOKENS: '10',
  });
  assert.equal(s.enabled, true);
  assert.equal(s.baseUrl, 'https://api.example.com/v1');
  assert.equal(s.timeoutMs, 60000);
  assert.equal(s.maxTokens, 256);
});
test('getAiSettings allows http only for localhost', () => {
  const base = { GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm' };
  assert.equal(getAiSettings({ ...base, GRAVION_AI_API_BASE_URL: 'http://localhost:11434/v1' }).enabled, true);
  assert.equal(getAiSettings({ ...base, GRAVION_AI_API_BASE_URL: 'https://user:pass@api.example.com' }).enabled, false);
});
test('safeProviderError never leaks the api key', () => {
  const out = safeProviderError(new Error('failed with key secretkey123'), 'secretkey123');
  assert.ok(!out.includes('secretkey123'));
});
test('retryAfterMs parses seconds and caps the wait', () => {
  const res = (v) => ({ headers: { get: () => v } });
  assert.equal(retryAfterMs(res('2')), 2000);
  assert.equal(retryAfterMs(res('999')), 5000);
  assert.equal(retryAfterMs(res(null)), 350);
  assert.equal(retryAfterMs(null), 350);
});

// --- triage keyword fallback ---
test('triageIssue keyword fallback only uses existing labels', async () => {
  const result = await triageIssue({
    issue: { title: 'Crash when exporting', body: 'it fails' },
    availableLabels: [{ name: 'bug' }],
    env: {},
  });
  assert.deepEqual(result.labels, ['bug']);
  assert.equal(result.source, 'keywords');
});
test('triageIssue with no matching label returns empty', async () => {
  const result = await triageIssue({
    issue: { title: 'Crash when exporting', body: '' },
    availableLabels: [{ name: 'wontfix' }],
    env: {},
  });
  assert.deepEqual(result.labels, []);
});
test('triageIssue preserves label casing from the repository', async () => {
  const result = await triageIssue({
    issue: { title: 'Security hole', body: 'auth bypass' },
    availableLabels: [{ name: 'Security' }],
    env: {},
  });
  assert.deepEqual(result.labels, ['Security']);
});
