'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPrIndex, pickIndexPaths } = require('../src/pr-index');
const { buildDigest, isoWeek, DIGEST_MARKER } = require('../src/digest');
const { scanFiles, suppressionFor, isFalsePositive, RULES } = require('../src/scan');
const { isPrivateHost, redactSecrets, isSafeRepoPath } = require('../src/security');
const { renderSarif, reviewDiff } = require('../src/cli');
const { mergeConfig } = require('../src/config');

const patch = (code) => `@@ -1 +1 @@\n+${code}`;
const scan1 = (code) => scanFiles([{ filename: 'src/a.js', patch: patch(code) }]);

test('scan covers 26 rule classes', () => {
  assert.equal(RULES.length, 26);
  assert.equal(new Set(RULES.map((r) => r.id)).size, 26);
});

test('new scan rules fire on risky lines', () => {
  assert.equal(scan1('vm.runInNewContext(code)').findings[0].rule, 'vm-code-execution');
  assert.equal(scan1('spawn(cmd, a, { shell: true })').findings[0].rule, 'shell-true-spawn');
  assert.equal(scan1('cur.execute(f"DELETE FROM t WHERE id={x}")').findings[0].rule, 'sql-fstring');
  assert.equal(scan1('res.cookie("s", id, { secure: false })').findings[0].rule, 'insecure-cookie-flags');
});

test('false-positive guards keep mitigated lines quiet', () => {
  assert.equal(scan1('const api_key = "your-example-key-123456";').findings.length, 0);
  assert.equal(scan1('el.innerHTML = DOMPurify.sanitize(html);').findings.length, 0);
  assert.equal(scan1('const debug = process.env.DEBUG;').findings.length, 0);
  assert.equal(isFalsePositive('xss-sink', 'a.innerHTML = escapeHtml(x)'), true);
});

test('inline suppression is explicit and rule-scoped', () => {
  assert.equal(suppressionFor('eval(x) // gravion-ignore'), 'all');
  assert.equal(suppressionFor('eval(x) // gravion-ignore:dynamic-code-eval'), 'dynamic-code-eval');
  assert.equal(scan1('eval(x); // gravion-ignore:dynamic-code-eval').findings.length, 0);
  assert.equal(scan1('eval(x); // gravion-ignore:xss-sink').findings.length, 1);
});

test('numeric IP forms cannot disguise private hosts', () => {
  assert.equal(isPrivateHost('2130706433'), true);
  assert.equal(isPrivateHost('0x7f000001'), true);
  assert.equal(isPrivateHost('3232235521'), true); // 192.168.0.1
  assert.equal(isPrivateHost('134744072'), false); // 8.8.8.8
});

test('redaction covers more token shapes and DB URLs', () => {
  const out = redactSecrets('gsk_abcdefghijklmnopqrstuvwxyz0123 hf_abcdefghijklmnopqrstuvwxyz0123 postgres://user:pass@host/db');
  assert.ok(!out.includes('gsk_') && !out.includes('hf_') && !out.includes('user:pass'));
});

test('windows drive paths are not safe repo paths', () => {
  assert.equal(isSafeRepoPath('C:/windows/system32'), false);
  assert.equal(isSafeRepoPath('src/index.js'), true);
});

test('pickIndexPaths prioritises changed files and skips sensitive/generated', () => {
  const tree = [
    { type: 'blob', path: 'src/deep/nested/file.js', size: 10 },
    { type: 'blob', path: 'src/changed.js', size: 10 },
    { type: 'blob', path: '.env', size: 10 },
    { type: 'blob', path: 'dist/bundle.js', size: 10 },
    { type: 'blob', path: 'README.md', size: 10 },
  ];
  const picked = pickIndexPaths(tree, ['src/changed.js']);
  assert.equal(picked[0], 'src/changed.js');
  assert.ok(!picked.includes('.env') && !picked.includes('dist/bundle.js'));
});

function fakeGithub() {
  const files = {
    'src/util.js': 'function helperFn() { return 1; }\nmodule.exports = { helperFn };',
    'src/app.js': "const { helperFn } = require('./util');\nhelperFn();",
    'src/api.js': "const { helperFn } = require('./util');\nhelperFn(); helperFn();",
  };
  return {
    rest: {
      git: { getTree: async () => ({ data: { truncated: false,
        tree: Object.keys(files).map((path) => ({ type: 'blob', path, size: 50 })) } }) },
      repos: { getContent: async ({ path }) => ({ data: { type: 'file',
        content: Buffer.from(files[path]).toString('base64') } }) },
    },
  };
}

test('PR index builds blast radius and callers from the API', async () => {
  const result = await buildPrIndex({ github: fakeGithub(), owner: 'o', repo: 'r',
    ref: 'abc', changedPaths: ['src/util.js'], symbols: ['helperFn'] });
  assert.ok(result);
  assert.equal(result.stats.files, 3);
  assert.deepEqual(result.blastRadius.map((b) => b.path).sort(), ['src/api.js', 'src/app.js']);
  assert.deepEqual(result.callersBySymbol.helperFn.sort(), ['src/api.js', 'src/app.js']);
});

test('PR index degrades to null without API surface', async () => {
  assert.equal(await buildPrIndex({ github: {}, owner: 'o', repo: 'r', ref: 'x' }), null);
  const broken = { rest: { git: { getTree: async () => { throw new Error('no'); } },
    repos: { getContent: async () => ({}) } } };
  assert.equal(await buildPrIndex({ github: broken, owner: 'o', repo: 'r', ref: 'x' }), null);
});

test('weekly digest is idempotent-marked and sanitised', () => {
  const now = new Date('2026-12-20T00:00:00Z');
  const old = new Date(now - 40 * 86400000).toISOString();
  const digest = buildDigest({ now, staleDays: 21,
    issues: [{ number: 1, title: 'Bug [click](https://evil.example)', updated_at: old }],
    prs: [{ number: 2, title: 'Feat', updated_at: now.toISOString(), pull_request: {} }] });
  assert.ok(digest.body.includes(DIGEST_MARKER(digest.week)));
  assert.ok(!digest.body.includes('[click]('));
  assert.equal(digest.staleCount, 1);
  assert.equal(isoWeek(new Date('2026-01-01T00:00:00Z')), '2026-W01');
});

test('config gates repo index on and digest off by default', () => {
  const cfg = mergeConfig({});
  assert.equal(cfg.features.repoIndex, true);
  assert.equal(cfg.features.weeklyDigest, false);
  assert.equal(mergeConfig({ features: { weeklyDigest: true } }).features.weeklyDigest, true);
});

test('SARIF output is valid 2.1.0 shape with locations', () => {
  const result = reviewDiff('diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n+eval(userInput)\n',
    { contents: {}, config: mergeConfig({}) });
  const sarif = JSON.parse(renderSarif(result));
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].tool.driver.name, 'Gravion Bot');
  assert.equal(sarif.runs[0].results[0].ruleId, 'dynamic-code-eval');
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine, 1);
});

test('digest and health slash commands are recognised', () => {
  const { parseCommand, COMMANDS } = require('../src/commands');
  assert.ok(COMMANDS.includes('digest') && COMMANDS.includes('health'));
  assert.equal(parseCommand('/gravion digest').name, 'digest');
  assert.equal(parseCommand('/gravion health').name, 'health');
});
