'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dash = require('../src/dashboard');
const sec = require('../src/security');
const auto = require('../src/automation');
const ver = require('../src/verify');
const review = require('../src/review');
const ai = require('../src/ai');
const { mergeConfig } = require('../src/config');

test('dashboard keeps review profile', () => {
  assert.equal(dash.buildConfig({ review: { profile: 'security' } }).review.profile, 'security');
  assert.equal(dash.buildConfig({ review: { profile: 'turbo' } }).review.profile, 'balanced');
});

test('generated workflow has discussion trigger and permission only when enabled', () => {
  const on = dash.generateWorkflow({});
  assert.match(on, /discussion:\n {4}types: \[created\]/);
  assert.match(on, /discussions: write/);
  assert.equal(dash.validateWorkflowYaml(on).ok, true);
  const off = dash.generateWorkflow({ features: { discussions: false } });
  assert.doesNotMatch(off, /discussion:/);
  assert.doesNotMatch(off, /discussions: write/);
  assert.match(on, /gravionbot@v3/);
  assert.match(dash.generateWorkflow({ ai: true }), /ai-api-base-url/);
});

test('workflow validator rejects write-all and moving refs', () => {
  assert.equal(dash.validateWorkflowYaml('name: x\non:\npermissions:\n  write-all\n').ok, false);
  assert.equal(dash.validateWorkflowYaml('name: x\non:\npermissions:\n  contents: read\nsteps:\n  - uses: a/b@main\n').ok, false);
});

test('markdown link injection is neutralised in comment text', () => {
  const out = sec.safeCommentText('[click](https://evil.example) ![x](https://evil.example/i.png)');
  assert.doesNotMatch(out, /(?<!\\)\]\(https/);
  const dep = auto.dependencySummary({ title: 'bump x from 1.0 to 2.0](http://evil)' });
  assert.doesNotMatch(dep.body, /(?<!\\)\]\(http/);
});

test('private host check has no fc-hostname false positive', () => {
  assert.equal(sec.isPrivateHost('fchost.example.com'), false);
  assert.equal(sec.isPrivateHost('fd12::1'), true);
  assert.equal(sec.isPrivateHost('fe80::1'), true);
  assert.equal(sec.validateProviderUrl('https://2130706433/').ok, false);
});

test('safe repo path validation', () => {
  assert.equal(sec.isSafeRepoPath('src/a.js'), true);
  assert.equal(sec.isSafeRepoPath('../etc/passwd'), false);
  assert.equal(sec.isSafeRepoPath('/etc/passwd'), false);
});

test('profiles differ in runtime behaviour knobs', () => {
  assert.equal(ver.profile('fast').verifier, false);
  assert.equal(ver.profile('balanced').verifier, true);
  assert.equal(ver.profile('deep').adjudication, true);
  assert.equal(ver.profile('security').securityOnly, true);
  assert.ok(ver.profile('fast').minimumConfidence > ver.profile('deep').minimumConfidence);
  assert.ok(ver.profile('deep').maxDiffChars > ver.profile('fast').maxDiffChars);
});

test('dedupe merges reworded same-line and near-line duplicates', () => {
  const f = (over) => ({ path: 'a.js', line: 10, title: 'Bug', ...over });
  assert.equal(ver.dedupeFindings([f(), f({ title: 'Other wording' })]).length, 1);
  assert.equal(ver.dedupeFindings([f(), f({ line: 12 })]).length, 1);
  assert.equal(ver.dedupeFindings([f(), f({ line: 30 })]).length, 2);
});

test('large PR prioritisation and coverage reporting', () => {
  const files = [
    { filename: 'package-lock.json', patch: '@@ -1 +1 @@\n+x' },
    { filename: 'src/auth.js', patch: '@@ -1 +1 @@\n+const a = 1;' },
    { filename: '.env', patch: '@@ -1 +1 @@\n+SECRET=1' },
    { filename: 'img.png' },
  ];
  const ctx = review.buildDiffContext(files, 100000);
  assert.equal(ctx.available[0].path, 'src/auth.js');
  assert.equal(ctx.coverage.filesAnalyzed, 2);
  assert.equal(ctx.coverage.incomplete, true);
  assert.ok(ctx.skipped.some((s) => s.path === '.env'));
  assert.ok(ctx.skipped.some((s) => s.path === 'img.png'));
});

test('normalizeFindings carries evidence impact recommendation', () => {
  const config = mergeConfig({});
  const added = new Map([['a.js', new Set([1])]]);
  const texts = new Map([['a.js', new Map([[1, 'eval(x)']])]]);
  const out = review.normalizeFindings([{
    path: 'a.js', line: 1, severity: 'high', confidence: 0.9, category: 'security',
    title: 'Eval', body: 'Dynamic evaluation of untrusted input here.',
    evidence: 'eval(x)', impact: 'Code execution', recommendation: 'Remove eval',
  }], added, config, { addedTexts: texts });
  assert.equal(out.length, 1);
  assert.equal(out[0].evidence, 'eval(x)');
  assert.equal(out[0].impact, 'Code execution');
  assert.equal(out[0].verified, false);
});

const ENV = { GRAVION_AI_API_KEY: 'test-key', GRAVION_AI_MODEL: 'm1', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' };
function fakeResponse(body, { status = 200, headers = {} } = {}) {
  return { ok: status >= 200 && status < 300, status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}
const okBody = (obj, usage) => ({ choices: [{ message: { content: JSON.stringify(obj) } }], usage });

test('provider usage and cost tracking', async () => {
  const fetchImpl = async () => fakeResponse(okBody({ ok: 1 }, { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }));
  const r = await ai.requestJsonWithUsage({ system: 's', user: 'u', env: { ...ENV, GRAVION_AI_COST_PER_1K_TOKENS_USD: '2' }, fetchImpl });
  assert.equal(r.usage.totalTokens, 150);
  assert.equal(r.estimatedCostUsd, 0.3);
  assert.ok(r.latencyMs >= 0);
});

test('provider redirect is blocked, not followed', async () => {
  const fetchImpl = async () => fakeResponse('', { status: 302, headers: { location: 'https://169.254.169.254/' } });
  await assert.rejects(ai.requestJson({ system: 's', user: 'u', env: ENV, fetchImpl }), /redirect/);
});

test('provider oversized response is rejected', async () => {
  const fetchImpl = async () => fakeResponse('x'.repeat(ai.MAX_RESPONSE_BYTES + 1));
  await assert.rejects(ai.requestJson({ system: 's', user: 'u', env: ENV, fetchImpl }), /size limit/);
});

test('provider fallback model is used after primary failure', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    const model = JSON.parse(opts.body).model; seen.push(model);
    return model === 'm1' ? fakeResponse('', { status: 400 }) : fakeResponse(okBody({ ok: 2 }));
  };
  const r = await ai.requestJson({ system: 's', user: 'u', env: { ...ENV, GRAVION_AI_FALLBACK_MODEL: 'm2' }, fetchImpl });
  assert.deepEqual(seen, ['m1', 'm1', 'm2']); // 400 retries without response_format, then fallback model
  assert.equal(r.ok, 2);
});

test('malformed provider JSON fails safely', async () => {
  const fetchImpl = async () => fakeResponse({ choices: [{ message: { content: 'not json' } }] });
  await assert.rejects(ai.requestJson({ system: 's', user: 'u', env: ENV, fetchImpl }), /invalid JSON/);
});
