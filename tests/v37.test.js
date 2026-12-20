'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathLabels, parseCodeowners, suggestReviewers, stalePrNudge } = require('../src/automation');
const { literalType, typeRisks, extractCalls } = require('../src/signatures');
const { buildIndex } = require('../src/repo-index');
const { initConfig, doctor, main } = require('../src/cli');
const { mergeConfig, validateConfig } = require('../src/config');
const { scanFiles } = require('../src/scan');

test('pathLabels classifies areas from changed paths', () => {
  assert.deepEqual(pathLabels([
    { filename: 'docs/guide.md' }, { filename: 'tests/a.test.js' },
    { filename: '.github/workflows/ci.yml' }, { filename: 'package-lock.json' },
    { filename: 'src/auth/login.js' }, { filename: 'src/plain.js' },
  ]), ['ci', 'dependencies', 'documentation', 'security', 'tests']);
  assert.deepEqual(pathLabels([]), []);
});

test('suggestReviewers honours last-match-wins and excludes author and bots', () => {
  const owners = '*.md @docs-team\n/src/ @alice\n/src/auth/ @bob @carol[bot]\n';
  const files = [{ filename: 'src/auth/login.js' }, { filename: 'README.md' }, { filename: 'src/util.js' }];
  assert.deepEqual(suggestReviewers(files, owners, 'bob'), ['alice', 'docs-team']);
  assert.deepEqual(suggestReviewers(files, '', 'bob'), []);
  assert.equal(parseCodeowners('# comment\n*.js someone@example.com\n').length, 0);
});

test('stalePrNudge targets reviewers when waiting, never drafts', () => {
  const old = new Date(Date.now() - 30 * 86400000).toISOString();
  const pr = { pull_request: {}, updated_at: old, requested_reviewers: [{ login: 'alice' }] };
  assert.deepEqual(stalePrNudge(pr), { audience: 'reviewers', reviewers: ['alice'] });
  assert.deepEqual(stalePrNudge({ pull_request: {}, updated_at: old }),
    { audience: 'author', reviewers: [] });
  assert.equal(stalePrNudge({ ...pr, draft: true }), null);
  assert.equal(stalePrNudge({ pull_request: {}, updated_at: new Date().toISOString() }), null);
  assert.equal(stalePrNudge({ updated_at: old }), null);
});

test('literalType only claims unambiguous primitives', () => {
  assert.equal(literalType('"x"'), 'string');
  assert.equal(literalType('`plain`'), 'string');
  assert.equal(literalType('`hi ${name}`'), null);
  assert.equal(literalType('42'), 'number');
  assert.equal(literalType('true'), 'boolean');
  assert.equal(literalType('someVar'), null);
  assert.equal(literalType('a + b'), null);
});

test('typeRisks flags literal mismatch only with import evidence', () => {
  const index = buildIndex({
    'src/lib.ts': 'export function greet(name: string, count: number) { return name; }\n',
    'src/main.ts': "import { greet } from './lib';\ngreet(42, 'two');\ngreet('ok', 2);\n",
    'src/other.ts': "greet(42, 'two');\n",
  });
  assert.equal(index.typeRisks.length, 2);
  assert.ok(index.typeRisks.every((r) => r.path === 'src/main.ts'));
  assert.equal(index.stats.typeRisks, 2);
});

test('typeRisks never claims union or any types', () => {
  const definitions = new Map([['f', [{ path: 'a.ts', line: 1, signature: 'f(x: string | number)',
    params: [{ name: 'x', type: 'string | number' }] }]]]);
  const calls = { 'a.ts': extractCalls('f(true);\n') };
  assert.equal(typeRisks(definitions, calls).length, 0);
});

test('init writes starter config once and doctor validates setup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravion-init-'));
  const first = initConfig(dir);
  assert.equal(first.ok, true);
  const written = JSON.parse(fs.readFileSync(path.join(dir, '.gravion.json'), 'utf8'));
  assert.equal(validateConfig(written).ok, true);
  assert.equal(initConfig(dir).ok, false);
  assert.equal(initConfig(dir, { force: true }).ok, true);
  const report = doctor(dir);
  assert.equal(report.ok, true);
  assert.ok(report.checks.some((c) => c.name === 'workflow' && c.status === 'warn'));
  fs.writeFileSync(path.join(dir, '.gravion.json'), '{broken');
  assert.equal(doctor(dir).ok, false);
});

test('cli init and doctor commands run through main', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravion-cli-'));
  const lines = [];
  assert.equal(main(['init'], { root: dir, stdout: (t) => lines.push(t) }), 0);
  assert.equal(main(['doctor'], { root: dir, stdout: (t) => lines.push(t) }), 0);
  assert.ok(lines.join('\n').includes('Doctor: setup usable.'));
});

test('new feature toggles merge and validate', () => {
  const cfg = mergeConfig({ features: { pathLabels: false, reviewerSuggestions: true } });
  assert.equal(cfg.features.pathLabels, false);
  assert.equal(cfg.features.reviewerSuggestions, true);
  assert.equal(mergeConfig().features.pathLabels, true);
  assert.equal(mergeConfig().features.reviewerSuggestions, false);
  assert.equal(validateConfig({ features: { pathLabels: 'yes' } }).ok, false);
});

test('precision: repeated-char sample secret in tests, real shape in src', () => {
  const line = "const api_key = '" + 'a'.repeat(24) + "';";
  const scan = (filename) => scanFiles([{ filename, patch: `@@ -1 +1,2 @@\n x\n+${line}\n` }]).findings;
  assert.equal(scan('tests/a.test.js').length, 0);
  assert.equal(scan('src/a.js').length, 1);
});

test('prAutomationExtras labels existing only and requests fresh reviewers once', async () => {
  const { prAutomationExtras } = require('../src/bot');
  const calls = { labels: [], reviewers: [] };
  const github = {
    paginate: async (fn, args) => fn(args),
    rest: {
      pulls: {
        listFiles: async () => [{ filename: 'docs/x.md' }, { filename: 'src/auth/a.js' }],
        requestReviewers: async (args) => { calls.reviewers.push(args.reviewers); },
      },
      issues: {
        listLabelsForRepo: async () => [{ name: 'documentation' }],
        addLabels: async (args) => { calls.labels.push(args.labels); },
      },
      repos: { getContent: async ({ path: p }) => {
        if (p !== '.github/CODEOWNERS') { const e = new Error('nf'); e.status = 404; throw e; }
        return { data: { content: Buffer.from('/src/auth/ @alice @bob\n').toString('base64') } };
      } },
    },
  };
  const config = mergeConfig({ features: { reviewerSuggestions: true } });
  const pr = { number: 7, user: { login: 'bob' }, requested_reviewers: [] };
  const extras = await prAutomationExtras(github, 'o', 'r', pr, config);
  assert.deepEqual(extras.pathLabels, ['documentation', 'security']);
  assert.deepEqual(calls.labels, [['documentation']]);
  assert.deepEqual(extras.reviewers, ['alice']);
  assert.deepEqual(calls.reviewers, [['alice']]);
  const dry = await prAutomationExtras(github, 'o', 'r', pr,
    mergeConfig({ features: { reviewerSuggestions: true }, dryRun: true }));
  assert.deepEqual(dry.reviewers, ['alice']);
  assert.equal(calls.reviewers.length, 1);
});
