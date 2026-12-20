'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildIndex, blastRadius, callersOf } = require('../src/repo-index');
const { validateCustomRule, compileCustomRules, applyCustomRules } = require('../src/custom-rules');
const { mergeConfig, validateConfig } = require('../src/config');
const { reviewDiff } = require('../src/cli');
const { findingsToDiagnostics, summarize } = require('../editors/vscode/findings');

const CONTENTS = {
  'src/auth.js': 'function login(u) { return check(u); }\nmodule.exports = { login };\n',
  'src/api.js': "const { login } = require('./auth');\nfunction handler(req) { return login(req.body); }\n",
  'src/app.js': "const { handler } = require('./api');\nhandler();\n",
  'src/util.js': 'function helper() { return 1; }\n',
};

test('repo index resolves imports and transitive blast radius', () => {
  const index = buildIndex(CONTENTS);
  assert.equal(index.stats.files, 4);
  assert.deepEqual(index.importsOf.get('src/api.js'), ['src/auth.js']);
  const blast = blastRadius(index, ['src/auth.js']);
  assert.deepEqual(blast, [
    { path: 'src/api.js', depth: 1 },
    { path: 'src/app.js', depth: 2 },
  ]);
  assert.deepEqual(blastRadius(index, ['src/util.js']), []);
  assert.deepEqual(callersOf(index, CONTENTS, 'login'), ['src/api.js']);
});

test('blast radius is bounded and cycle-safe', () => {
  const cyclic = {
    'a.js': "require('./b');\n", 'b.js': "require('./a');\nrequire('./c');\n", 'c.js': "require('./b');\n",
  };
  const index = buildIndex(cyclic);
  const blast = blastRadius(index, ['a.js'], { maxDepth: 5, maxResults: 2 });
  assert.ok(blast.length <= 2);
  assert.ok(!blast.some((b) => b.path === 'a.js'));
});

test('custom rules validate, compile and fire on added lines only', () => {
  const { rules, warnings } = compileCustomRules([
    { id: 'no-console', pattern: 'console\\.log\\(', severity: 'low', title: 'Debug logging', advice: 'Use logger.' },
    { id: 'bad-regex', pattern: '([', title: 'Broken' },
    { id: 'redos', pattern: '(a+)+$', title: 'Catastrophic' },
    { id: 'no-console', pattern: 'x', title: 'Duplicate' },
  ]);
  assert.equal(rules.length, 1);
  assert.equal(warnings.length, 3);
  const files = [{ filename: 'src/api.js', status: 'modified',
    patch: '@@ -1,2 +1,3 @@\n const x = 1;\n+console.log(req.body);\n // console.log(old);\n' }];
  const { findings, totalFindings } = applyCustomRules(files, rules);
  assert.equal(totalFindings, 1);
  assert.equal(findings[0].rule, 'custom:no-console');
  assert.equal(findings[0].line, 2);
});

test('custom rule paths filter and validation rejects bad shapes', () => {
  assert.ok(validateCustomRule({ id: 'Bad Id', pattern: 'x', title: 't' }));
  assert.ok(validateCustomRule({ id: 'ok', pattern: 'x'.repeat(301), title: 't' }));
  assert.equal(validateCustomRule({ id: 'ok', pattern: 'x', title: 't' }), null);
  const { rules } = compileCustomRules([
    { id: 'src-only', pattern: 'TODO', title: 'Todo', paths: 'src/' }]);
  const files = [
    { filename: 'docs/a.md', patch: '@@ -0,0 +1 @@\n+TODO later\n' },
    { filename: 'src/a.js', patch: '@@ -0,0 +1 @@\n+// TODO later\n+const TODO = 1;\n' },
  ];
  const { findings } = applyCustomRules(files, rules);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, 'src/a.js');
});

test('config carries customRules with caps and validation', () => {
  const cfg = mergeConfig({ review: { customRules: [{ id: 'a', pattern: 'x', title: 't' }] } });
  assert.equal(cfg.review.customRules.length, 1);
  assert.equal(cfg.features.customRules, true);
  assert.equal(validateConfig({ review: { customRules: 'nope' } }).ok, false);
  assert.equal(mergeConfig({}).review.customRules.length, 0);
});

test('CLI review reports blast radius, index stats and custom findings', () => {
  const diff = [
    'diff --git a/src/auth.js b/src/auth.js',
    '--- a/src/auth.js', '+++ b/src/auth.js',
    '@@ -1,1 +1,2 @@',
    ' function login(u) { return check(u); }',
    '+console.log(u);',
  ].join('\n');
  const config = mergeConfig({ review: { customRules: [
    { id: 'no-console', pattern: 'console\\.log\\(', severity: 'medium', title: 'Debug logging' }] } });
  const result = reviewDiff(diff, { contents: CONTENTS, config });
  assert.equal(result.index.files, 4);
  assert.deepEqual(result.blastRadius.map((b) => b.path), ['src/api.js', 'src/app.js']);
  assert.ok(result.findings.some((f) => f.rule === 'custom:no-console'));
});

test('editor diagnostics mapping is zero-based and severity-mapped', () => {
  const byPath = findingsToDiagnostics({ findings: [
    { path: 'src/auth.js', line: 2, severity: 'high', title: 'Eval', advice: 'Remove it.', rule: 'dynamic-code-eval' },
    { path: 'src/auth.js', line: 5, severity: 'low', title: 'Debug', advice: 'Off.', rule: 'debug-mode-enabled' },
    { path: '', line: 1, severity: 'high', title: 'skip', advice: 'skip' },
  ] });
  const diagnostics = byPath.get('src/auth.js');
  assert.equal(diagnostics.length, 2);
  assert.equal(diagnostics[0].line, 1);
  assert.equal(diagnostics[0].level, 'error');
  assert.equal(diagnostics[1].level, 'information');
  assert.match(summarize({ findings: [1], risk: { level: 'high' }, blastRadius: [1, 2] }),
    /1 finding\(s\), risk HIGH, 2 dependent/);
});
