'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { triageIssue } = require('../src/triage');

test('keyword fallback never suggests labels missing from the repository', async () => {
  const result = await triageIssue({
    issue: { title: 'Feature request: add support', body: 'Please add this capability.' },
    availableLabels: [{ name: 'bug' }], env: {},
  });
  assert.deepEqual(result.labels, []);
  assert.equal(result.source, 'keywords');
});

test('AI triage output is constrained to existing allowed labels', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ labels: ['security', 'made-up'], summary: 'Potential issue.', missing: ['Version number'], priority: 'normal', securityConcern: false }) } }] }),
  });
  try {
    const result = await triageIssue({
      issue: { title: 'A report', body: 'Some details.' },
      availableLabels: [{ name: 'bug' }, { name: 'security' }],
      env: { GRAVION_AI_API_KEY: 'test', GRAVION_AI_MODEL: 'mock', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' },
    });
    assert.deepEqual(result.labels, ['security']);
    assert.deepEqual(result.missing, ['Version number']);
  } finally { global.fetch = originalFetch; }
});
