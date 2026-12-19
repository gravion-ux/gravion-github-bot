'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeConfig } = require('../src/config');
const { parseAddedLines, assessRisk, buildDiffContext, normalizeFindings } = require('../src/review');

test('added-line parser honours unified diff hunk offsets', () => {
  const patch = [
    '@@ -10,3 +10,4 @@',
    ' context',
    '-old line',
    '+new line A',
    '+new line B',
    '@@ -30,1 +31,2 @@',
    '+second hunk',
  ].join('\n');
  assert.deepEqual([...parseAddedLines(patch)], [11, 12, 31]);
});

test('risk score notices high-risk paths and large changes', () => {
  const result = assessRisk([{ filename: 'src/auth/login.js' }, { filename: '.github/workflows/deploy.yml' }], 600, 30);
  assert.equal(result.level, 'high');
  assert.ok(result.reasons.length >= 2);
});

test('diff builder excludes secrets and tracks changed lines', () => {
  const result = buildDiffContext([
    { filename: '.env', patch: '@@ -1 +1 @@\n-abc\n+password=abc' },
    { filename: 'src/a.js', patch: '@@ -1 +1 @@\n-old\n+new' },
  ], 1000);
  assert.deepEqual(result.available.map((item) => item.path), ['src/a.js']);
  assert.ok(result.addedLines.get('src/a.js').has(1));
});

test('findings must point to added diff lines and exceed confidence threshold', () => {
  const added = new Map([['src/app.js', new Set([8])]]);
  const config = mergeConfig({ review: { minimumConfidence: 0.8 } });
  const out = normalizeFindings([
    { path: 'src/app.js', line: 8, severity: 'high', confidence: 0.92, title: 'Unsafe input', body: 'The value reaches a sensitive operation without validation.' },
    { path: 'src/app.js', line: 7, severity: 'high', confidence: 0.99, title: 'Wrong line', body: 'This line is not part of the added diff and should be rejected.' },
    { path: 'src/app.js', line: 8, severity: 'high', confidence: 1.2, title: 'Invalid confidence', body: 'This finding has an impossible confidence value and should be rejected.' },
    { path: 'src/app.js', line: 8, severity: 'medium', confidence: 0.3, title: 'Low confidence', body: 'This finding is too speculative to report to the author.' },
  ], added, config);
  assert.equal(out.length, 1);
  assert.equal(out[0].line, 8);
});

test('end-to-end review publishes only a verified added-line comment', async () => {
  const { reviewPullRequest } = require('../src/review');
  const originalFetch = global.fetch;
  const responses = [
    { summary: 'A potentially unsafe value reaches eval.', findings: [{ path: 'src/app.js', line: 2, severity: 'high', confidence: 0.96, category: 'security', title: 'Unsafe evaluation', body: 'This added line evaluates user-controlled data. Validate or remove dynamic evaluation to avoid code execution.' }], suggested_tests: ['Add a regression test for untrusted input.'] },
    { approvedIndices: [0] },
  ];
  global.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(responses.shift()) } }] }) });
  const captured = [];
  const github = {
    paginate: async (fn, args) => fn(args),
    rest: {
      pulls: {
        listFiles: async () => ({ data: [{ filename: 'src/app.js', status: 'modified', patch: '@@ -1,2 +1,3 @@\n const safe = true;\n+eval(userInput);\n const done = true;' }] }),
        listReviews: async () => ({ data: [] }),
        createReview: async (args) => captured.push(args),
      },
    },
  };
  try {
    const result = await reviewPullRequest({
      github,
      context: { repo: { owner: 'o', repo: 'r' }, payload: { pull_request: { number: 9, head: { sha: 'abc123def' }, additions: 1, deletions: 0 } } },
      env: { GRAVION_AI_API_KEY: 'mock-key', GRAVION_AI_MODEL: 'mock-model', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' },
      config: mergeConfig(), core: { info() {}, warning() {} },
    });
    assert.equal(result.status, 'published');
    assert.equal(result.findings, 1);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'COMMENT');
    assert.equal(captured[0].commit_id, 'abc123def');
    assert.equal(captured[0].comments[0].path, 'src/app.js');
    assert.equal(captured[0].comments[0].line, 2);
  } finally { global.fetch = originalFetch; }
});
