'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles } = require('../src/scan');
const { mergeConfig } = require('../src/config');
const { chunkDiffContext, skippedDetails, overflowSummary, renderScanBody,
  buildDiffContext, prioritizeFiles } = require('../src/review');
const { reviewDiff, parseArgs } = require('../src/cli');
const { retrySafe } = require('../src/github-api');

const patch = (lines) => `@@ -1,1 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`;
const file = (filename, lines) => ({ filename, status: 'modified', patch: patch(lines) });

test('findings cap is severity-first and overflow is counted, not hidden', () => {
  const files = [];
  for (let i = 0; i < 40; i += 1) files.push(file(`src/m${i}.js`, ["el.innerHTML = userHtml;"]));
  for (let i = 0; i < 40; i += 1) files.push(file(`src/h${i}.js`, ['eval(userInput);']));
  const r = scanFiles(files, { maxFindings: 50 });
  assert.equal(r.totalFindings, 80);
  assert.equal(r.findings.length, 50);
  assert.equal(r.overflowCount, 30);
  assert.ok(r.findings.slice(0, 40).every((f) => f.severity === 'high'));
  assert.equal(r.overflowBySeverity.medium, 30);
  const body = renderScanBody('abc', r, { level: 'high', score: 90 }, []);
  assert.match(body, /showing 50 of 80/);
  assert.match(body, /30 more not shown inline \(30 medium\)/);
});

test('cap is configurable upward via limits', () => {
  const cfg = mergeConfig({ limits: { maxScanFindings: 150, maxInlineFindings: 60, maxAiChunks: 12, maxReviewFiles: 900 } });
  assert.equal(cfg.limits.maxScanFindings, 150);
  assert.equal(cfg.limits.maxInlineFindings, 60);
  assert.equal(cfg.limits.maxAiChunks, 12);
  assert.equal(cfg.limits.maxReviewFiles, 900);
});

test('skipped files render as collapsible list in the comment body', () => {
  const skipped = [{ path: 'src/a.js', reason: 'diff budget exhausted' },
    { path: 'img/logo.png', reason: 'no patch available (binary or too large)' }];
  const lines = skippedDetails(skipped).join('\n');
  assert.match(lines, /<details>/);
  assert.match(lines, /Skipped files \(2\)/);
  assert.match(lines, /src\/a\.js/);
  const body = renderScanBody('abc', { findings: [], totalFindings: 0, score: 0 },
    { level: 'low', score: 0 }, skipped);
  assert.match(body, /Skipped files \(2\)/);
});

test('chunking covers by chars and reports dropped files honestly', () => {
  const available = Array.from({ length: 100 }, (_, i) => ({ path: `src/f${i}.js`, patch: 'x'.repeat(1000) }));
  const { chunks, droppedFiles, totalChunks } = chunkDiffContext(available,
    { chunkFiles: 25, chunkChars: 10000, maxChunks: 4 });
  assert.equal(totalChunks, 10);
  assert.equal(chunks.length, 4);
  assert.equal(droppedFiles.length, 60);
  assert.match(droppedFiles[0].reason, /maxAiChunks/);
});

test('large PR: risk files prioritized before cap, budget spread across files', () => {
  const files = [];
  for (let i = 0; i < 500; i += 1) files.push(file(`docs/page${i}.md`, ['hello world '.repeat(50)]));
  files.push(file('src/auth/login.js', ['eval(userInput);']));
  const ordered = prioritizeFiles(files);
  assert.equal(ordered[0].filename, 'src/auth/login.js');
  const { available, coverage } = buildDiffContext(files, 60000);
  assert.ok(available.length > 50, `analyzed ${available.length}`);
  assert.equal(available[0].path, 'src/auth/login.js');
  assert.ok(coverage.percent > 10);
});

test('CLI --max-findings raises cap and overflow is reported', () => {
  let diff = '';
  for (let i = 0; i < 60; i += 1) {
    diff += `diff --git a/src/f${i}.js b/src/f${i}.js\n--- a/src/f${i}.js\n+++ b/src/f${i}.js\n@@ -1,1 +1,1 @@\n+eval(userInput);\n`;
  }
  const capped = reviewDiff(diff, { contents: {} });
  assert.equal(capped.findings.length, 50);
  assert.equal(capped.totalFindings, 60);
  assert.equal(capped.overflowCount, 10);
  const raised = reviewDiff(diff, { contents: {}, maxFindings: 100 });
  assert.equal(raised.findings.length, 60);
  assert.equal(raised.overflowCount, 0);
  assert.equal(parseArgs(['review', '--max-findings', '100']).maxFindings, 100);
});

test('retrySafe honours Retry-After on rate limits', async () => {
  const sleeps = [];
  let calls = 0;
  const result = await retrySafe(async () => {
    calls += 1;
    if (calls === 1) {
      const err = new Error('rate limit'); err.status = 429;
      err.response = { headers: { 'retry-after': '2' } };
      throw err;
    }
    return 'ok';
  }, { sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(result, 'ok');
  assert.deepEqual(sleeps, [2000]);
});

test('overflowSummary is null when nothing overflowed', () => {
  assert.equal(overflowSummary('AI review', 5, 5, {}), null);
});
