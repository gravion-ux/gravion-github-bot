'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles, addedLineTexts } = require('../src/scan');
const { mergeConfig } = require('../src/config');

const patch = (lines) => `@@ -1,1 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`;
const file = (filename, lines, extra = {}) => ({ filename, status: 'modified', patch: patch(lines), ...extra });

test('scan flags eval on added line with exact line number', () => {
  const r = scanFiles([file('src/a.js', ['const x = 1;', 'eval(userInput);'])]);
  assert.equal(r.totalFindings, 1);
  assert.equal(r.findings[0].rule, 'dynamic-code-eval');
  assert.equal(r.findings[0].line, 2);
  assert.ok(r.score > 0);
});

test('scan flags SQL interpolation, TLS off, wildcard CORS, weak crypto', () => {
  const r = scanFiles([file('src/b.js', [
    'db.query("SELECT * FROM users WHERE id=" + id);',
    'const agent = { rejectUnauthorized: false };',
    "res.set('Access-Control-Allow-Origin', '*');",
    "crypto.createHash('md5').update(data);",
  ])]);
  const rules = r.findings.map((f) => f.rule);
  for (const id of ['sql-string-building', 'tls-verification-disabled', 'wildcard-cors', 'weak-crypto']) assert.ok(rules.includes(id), id);
});

test('scan never echoes secret values', () => {
  const r = scanFiles([file('src/c.js', ["const api_key = 'supersecretvalue123';"])]);
  assert.equal(r.findings[0].rule, 'secret-like-assignment');
  assert.ok(!JSON.stringify(r).includes('supersecretvalue123'));
});

test('scan skips comments, removed files and clean code', () => {
  const r = scanFiles([
    file('src/d.js', ['// eval(x) is bad', 'const y = safeParse(input);']),
    file('src/e.js', ['eval(x);'], { status: 'removed' }),
  ]);
  assert.equal(r.totalFindings, 0);
  assert.equal(r.score, 0);
});

test('scan relaxes pattern rules in tests but still flags secrets', () => {
  const r = scanFiles([file('tests/a.test.js', ['eval(fixture);', "const password = 'hunter2hunter2';"])]);
  assert.deepEqual(r.findings.map((f) => f.rule), ['secret-like-assignment']);
});

test('scan flags sensitive paths without reading contents', () => {
  const r = scanFiles([{ filename: '.env', status: 'modified', patch: patch(['SECRET=abc']) }]);
  assert.equal(r.findings[0].rule, 'sensitive-path');
  assert.ok(!JSON.stringify(r).includes('SECRET=abc'));
});

test('scan score caps at 100 and findings cap applies', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `eval(x${i});`);
  const r = scanFiles([file('src/f.js', lines)], { maxFindings: 5 });
  assert.equal(r.score, 100);
  assert.equal(r.findings.length, 5);
  assert.equal(r.totalFindings, 20);
});

test('addedLineTexts tracks hunk offsets', () => {
  const out = addedLineTexts('@@ -10,2 +20,3 @@\n context\n+added\n-removed');
  assert.deepEqual(out, [{ line: 21, text: 'added' }]);
});

test('config defaults: securityScan on, dryRun off, comment cap clamped', () => {
  const c = mergeConfig({ limits: { maxCommentsPerRun: 9999 } });
  assert.equal(c.features.securityScan, true);
  assert.equal(c.dryRun, false);
  assert.equal(c.limits.maxCommentsPerRun, 50);
  assert.equal(mergeConfig({ dryRun: true }).dryRun, true);
  assert.equal(mergeConfig({ features: { securityScan: false } }).features.securityScan, false);
});

test('scan covers traversal, deserialization, jwt, redirect, xxe, timing, merge, debug', () => {
  const cases = [
    ['fs.readFile(req.params.name, cb)', 'path-traversal-user-input'],
    ['data = pickle.loads(blob)', 'insecure-deserialization'],
    ['const claims = jwt.decode(token);', 'jwt-verification-skipped'],
    ['res.redirect(req.query.next)', 'open-redirect-user-input'],
    ['parser = etree.XMLParser()', 'xxe-parser'],
    ['if (token === req.headers.token) ok();', 'timing-unsafe-secret-compare'],
    ['Object.assign(config, req.body)', 'prototype-pollution-merge'],
    ['const opts = { debug: true };', 'debug-mode-enabled'],
  ];
  for (const [code, rule] of cases) {
    const r = scanFiles([file('src/a.js', [code])]);
    assert.ok(r.findings.some((f) => f.rule === rule), `${rule} for ${code}`);
  }
});

test('scan new rules stay quiet on safe counterparts', () => {
  const safe = [
    'res.redirect("/dashboard")',
    'const claims = jwt.verify(token, key);',
    'data = yaml.load(text, Loader=yaml.SafeLoader)',
    'parser = etree.XMLParser(resolve_entities=False)',
  ];
  for (const code of safe) {
    const r = scanFiles([file('src/a.js', [code])]);
    assert.equal(r.findings.length, 0, code);
  }
});
