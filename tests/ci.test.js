'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeConfig } = require('../src/config');
const { diagnoseWorkflowRun } = require('../src/ci');

test('CI diagnosis reports failed job metadata without pretending to inspect logs', async () => {
  const calls = [];
  const github = {
    paginate: async (fn, args) => fn(args),
    rest: {
      actions: { listJobsForWorkflowRun: async () => ({ data: { jobs: [
        { name: '@everyone <img src=x onerror=alert(1)>', conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/5', steps: [{ name: 'Install', conclusion: 'success' }, { name: '@all <!-- notify -->', conclusion: 'failure' }] },
      ] } }) },
      issues: {
        listComments: async () => [],
        createComment: async (args) => calls.push(args),
      },
    },
  };
  const result = await diagnoseWorkflowRun({
    github,
    context: { repo: { owner: 'o', repo: 'r' }, payload: { workflow_run: { id: 5, name: '@everyone <svg onload=alert(1)>', conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/5', pull_requests: [{ number: 8 }] } } },
    env: {}, config: mergeConfig(), core: { info() {}, warning() {} },
  });
  assert.equal(result.status, 'published');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].body.includes('onerror=alert(1)'));
  assert.ok(!calls[0].body.includes('@everyone'));
  assert.ok(!calls[0].body.includes('@all'));
  assert.ok(!calls[0].body.includes('<svg'));
  assert.ok(!calls[0].body.includes('<!-- notify -->'));
  assert.ok(calls[0].body.includes('not raw logs'));
});
