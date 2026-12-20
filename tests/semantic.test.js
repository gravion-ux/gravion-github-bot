'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extractSignatures, extractCalls, arityRisks } = require('../src/signatures');
const { buildIndex, signatureContext } = require('../src/repo-index');
const { scanFiles, stripRegexLiterals } = require('../src/scan');
const { isSensitivePath } = require('../src/security');
const { packageExtension, validateManifest } = require('../scripts/package-extension');

function scan(filename, code) {
  return scanFiles([{ filename, patch: `@@ -1 +1 @@\n+${code}` }]).findings;
}

test('signatures: JS function, arrow, destructured and default params', () => {
  const sigs = extractSignatures([
    'function add(a, b = 1) { return a + b; }',
    'const run = async (opts, ...rest) => opts;',
    'function build({ issues = [], now = new Date() } = {}) { return issues; }',
  ].join('\n'));
  const byName = Object.fromEntries(sigs.map((s) => [s.name, s]));
  assert.equal(byName.add.required, 1);
  assert.equal(byName.add.max, 2);
  assert.equal(byName.run.async, true);
  assert.equal(byName.run.hasRest, true);
  assert.equal(byName.build.required, 0);
  assert.equal(byName.build.max, 1);
});

test('signatures: Python annotations and return type', () => {
  const [sig] = extractSignatures('def check(module: str, strict: bool = False) -> bool:\n    return True');
  assert.equal(sig.name, 'check');
  assert.equal(sig.required, 1);
  assert.equal(sig.returnType, 'bool');
  assert.match(sig.signature, /check\(module: str, strict: bool\?\) -> bool/);
});

test('signatures: nested defaults do not truncate the parameter list', () => {
  const [sig] = extractSignatures(
    'function digest({ issues = [], now = new Date(), staleDays = 21 } = {}) { return now; }');
  assert.equal(sig.max, 1);
  assert.equal(sig.required, 0);
});

test('calls: nested objects/arrows do not corrupt argument count', () => {
  const calls = extractCalls('createLogger({ sink: (line) => core.info(line), base: { repo } });');
  const call = calls.find((c) => c.name === 'createLogger');
  assert.equal(call.argCount, 1);
});

test('calls: method calls and docstring mentions are not plain call sites', () => {
  const calls = extractCalls([
    '"""Like check(), but raises."""',
    'value = Path(x).resolve()',
    '# rollback() restores',
    'real(1)',
  ].join('\n'));
  assert.deepEqual(calls.filter((c) => !c.receiver).map((c) => c.name), ['Path', 'real']);
});

test('arity: import-linked mismatch flagged, unlinked same-name ignored', () => {
  const index = buildIndex({
    'src/a.js': 'function add(a, b) { return a + b; }\nmodule.exports = { add };',
    'src/b.js': "const { add } = require('./a');\nadd(1);\nadd(1, 2, 3);",
    'src/c.js': 'add(1);', // no import: could be anything, no claim
  });
  assert.equal(index.arityRisks.length, 2);
  assert.ok(index.arityRisks.every((r) => r.path === 'src/b.js'));
  const ctx = signatureContext(index, ['add']);
  assert.equal(ctx[0].definitions[0].signature, 'add(a, b)');
  assert.deepEqual(ctx[0].callers, ['src/b.js']);
});

test('arity: spread arguments and rest params never claim', () => {
  const index = buildIndex({
    'src/a.js': 'function sum(...nums) { return nums; }\nfunction pair(a, b) { return a; }',
    'src/b.js': "const { sum, pair } = require('./a');\nsum(1, 2, 3);\npair(...items);",
  });
  assert.equal(index.arityRisks.length, 0);
});

test('precision: benchmark/sample/docs/data paths keep only secret rule', () => {
  assert.equal(scan('scripts/benchmark.js', 'eval(userInput)').length, 0);
  assert.equal(scan('README.md', 'const h = createHash("sha1");').length, 0);
  assert.equal(scan('src/weights.json', '{"sql_injection": 1}').length, 0);
  assert.equal(scan('src/a.js', 'eval(userInput)').length, 1);
});

test('precision: rule-definition lines do not match their own patterns', () => {
  assert.equal(scan('src/scan.js',
    'pattern: /\\b(pickle\\.loads?|yaml\\.load)\\b/,').length, 0);
  assert.equal(scan('src/scan.js',
    "{ id: 'open-redirect-user-input', severity: 'medium',").length, 0);
  // Division is not a regex literal; real code after it still scans.
  assert.equal(scan('src/a.js', 'const x = a / b / c; eval(y)')[0].rule,
    'dynamic-code-eval');
  assert.ok(stripRegexLiterals('pattern: /eval\\(/,').includes('/…/'));
});

test('precision: SQL rule needs real SQL shape, prose update is safe', () => {
  assert.equal(scan('src/a.js', 'body: `Dependency update: x ${y}`').length, 0);
  assert.equal(scan('src/a.js',
    'db.query("UPDATE users SET name=" + name)')[0].rule, 'sql-string-building');
  assert.equal(scan('src/a.js',
    'db.query("SELECT * FROM t WHERE id=" + id)')[0].rule, 'sql-string-building');
});

test('precision: sequential sample secrets in fixtures, real shape in src', () => {
  assert.equal(scan('tests/a.test.js',
    "const api_key = 'sk-test-1234567890abcdef';").length, 0);
  assert.equal(scan('src/a.js',
    "const api_key = 'sk-live-9f8e7d6c5b4a3210';").length, 1);
});

test('precision: secret-scan workflow is tooling, credential files still flag', () => {
  assert.equal(isSensitivePath('.github/workflows/secret-scan.yml'), false);
  assert.equal(isSensitivePath('.env'), true);
  assert.equal(isSensitivePath('config/secrets.yml'), true);
  assert.equal(isSensitivePath('keys/prod.pem'), true);
});

test('editor extension: manifest valid and vsix package builds', () => {
  const manifest = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'editors', 'vscode', 'package.json'), 'utf8'));
  assert.deepEqual(validateManifest(manifest), []);
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravion-vsix-'));
  const result = packageExtension({ outDir });
  const bytes = fs.readFileSync(result.outFile);
  assert.equal(bytes.readUInt32LE(0), 0x04034b50); // zip local header
  assert.ok(result.entries.includes('extension.vsixmanifest'));
  assert.ok(result.entries.includes('extension/icon.png'));
  assert.ok(result.bytes > 5000);
  fs.rmSync(outDir, { recursive: true, force: true });
});

test('arityRisks direct: ambiguous definitions never claim', () => {
  const definitions = new Map([['run', [
    { path: 'a.js', line: 1, required: 2, max: 2, hasRest: false, signature: 'run(a, b)' },
    { path: 'b.js', line: 1, required: 0, max: 0, hasRest: false, signature: 'run()' },
  ]]]);
  const risks = arityRisks(definitions,
    { 'c.js': [{ name: 'run', receiver: null, argCount: 1, line: 3 }] });
  assert.equal(risks.length, 0);
});
