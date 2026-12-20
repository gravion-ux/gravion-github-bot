'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractImports, extractSymbols, fileContext, findLocalCallers, buildRepoContext } = require('../src/context');
const { suggestFix, suggestionBlock } = require('../src/fixes');
const { parseUnifiedDiff, reviewDiff, renderText, parseArgs, main } = require('../src/cli');
const { reviewPrompt } = require('../src/review');
const { mergeConfig } = require('../src/config');

const PATCH = [
  '@@ -1,3 +1,6 @@',
  " const fs = require('node:fs');",
  "+const { verifyToken } = require('./auth');",
  '+function checkSession(user) { return verifyToken(user); }',
  '+const agent = new https.Agent({ rejectUnauthorized: false });',
  ' module.exports = {};',
].join('\n');

test('context extracts imports and defined symbols from a patch', () => {
  const ctx = fileContext({ filename: 'src/session.js', patch: PATCH });
  assert.ok(ctx.imports.includes('node:fs'));
  assert.ok(ctx.imports.includes('./auth'));
  assert.ok(ctx.symbols.includes('checkSession'));
});

test('extractImports handles python and go forms', () => {
  assert.ok(extractImports('from flask import Flask\nimport os').includes('flask'));
  assert.ok(extractSymbols('def handle_request(req):\n    pass').includes('handle_request'));
  assert.ok(extractSymbols('func HandleLogin(w http.ResponseWriter) {}').includes('HandleLogin'));
});

test('findLocalCallers finds callers and excludes the defining file', () => {
  const contents = {
    'src/session.js': 'function checkSession(u) {}',
    'src/routes.js': 'const ok = checkSession(req.user);',
    'src/other.js': 'nothing here',
  };
  assert.deepEqual(findLocalCallers('checkSession', contents, 'src/session.js'), ['src/routes.js']);
});

test('buildRepoContext adds callers and history, degrades on API failure', async () => {
  const github = { rest: {
    search: { code: async () => ({ data: { items: [{ path: 'src/routes.js' }, { path: 'src/session.js' }] } }) },
    repos: { listCommits: async () => ({ data: [{ sha: 'abcdef1234', commit: { message: 'fix session\n\nbody' } }] }) },
  } };
  const [ctx] = await buildRepoContext({ github, owner: 'o', repo: 'r',
    files: [{ filename: 'src/session.js', patch: PATCH }] });
  assert.deepEqual(ctx.callers.checkSession, ['src/routes.js']);
  assert.equal(ctx.recentCommits[0].sha, 'abcdef1');
  assert.equal(ctx.recentCommits[0].message, 'fix session');

  const broken = { rest: {
    search: { code: async () => { throw new Error('rate limited'); } },
    repos: { listCommits: async () => { throw new Error('nope'); } },
  } };
  const [ctx2] = await buildRepoContext({ github: broken, owner: 'o', repo: 'r',
    files: [{ filename: 'src/session.js', patch: PATCH }] });
  assert.deepEqual(ctx2.callers, {});
  assert.deepEqual(ctx2.recentCommits, []);
});

test('review prompt carries repo context and blast-radius instruction', () => {
  const prompt = reviewPrompt([], { level: 'low', score: 0, reasons: [] },
    [{ path: 'src/session.js', imports: ['./auth'], symbols: ['checkSession'], callers: { checkSession: ['src/routes.js'] } }]);
  assert.match(prompt.system, /blast radius/);
  assert.match(prompt.user, /src\/routes\.js/);
});

test('suggestFix produces deterministic one-click fixes', () => {
  assert.equal(suggestFix('const a = { rejectUnauthorized: false };').replacement,
    'const a = { rejectUnauthorized: true };');
  assert.equal(suggestFix('DEBUG = True').replacement, 'DEBUG = False');
  assert.equal(suggestFix("createHash('md5')").replacement, "createHash('sha256')");
  assert.equal(suggestFix('el.innerHTML = name;').replacement, 'el.textContent = name;');
  assert.match(suggestionBlock('debug: true,'), /```suggestion\ndebug: false,\n```/);
});

test('suggestFix refuses judgement calls, fences and secret-bearing lines', () => {
  assert.equal(suggestFix('const x = eval(input);'), null);
  assert.equal(suggestFix('debug: true ```'), null);
  assert.equal(suggestFix("const api_key = 'sk-live-1234567890abcdef'; debug: true"), null);
  assert.equal(suggestionBlock('const x = 1;'), '');
});

const DIFF = [
  'diff --git a/src/session.js b/src/session.js',
  '--- a/src/session.js',
  '+++ b/src/session.js',
  PATCH,
  'diff --git a/src/old.js b/src/old.js',
  'deleted file mode 100644',
  '--- a/src/old.js',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-gone();',
].join('\n');

test('CLI parses unified diffs including deletions', () => {
  const files = parseUnifiedDiff(DIFF);
  assert.equal(files.length, 2);
  assert.equal(files[0].filename, 'src/session.js');
  assert.equal(files[1].status, 'removed');
});

test('CLI review finds scan issues, suggested fixes and local callers', () => {
  const result = reviewDiff(DIFF, { contents: {
    'src/routes.js': 'checkSession(req.user);',
  } });
  const tls = result.findings.find((f) => f.rule === 'tls-verification-disabled');
  assert.ok(tls, 'tls finding expected');
  assert.match(tls.suggestedFix, /rejectUnauthorized: true/);
  const ctx = result.context.find((c) => c.path === 'src/session.js');
  assert.deepEqual(ctx.callers.checkSession, ['src/routes.js']);
  assert.match(renderText(result), /Suggested fix:/);
});

test('CLI exit codes honour --fail-on and version/help work', () => {
  const out = [];
  const io = { stdout: (t) => out.push(t), root: process.cwd() };
  assert.equal(main(['version'], io), 0);
  assert.equal(main(['help'], io), 0);
  assert.equal(main(['bogus'], io), 2);
  assert.deepEqual(parseArgs(['review', '--fail-on', 'low', '--format', 'json']),
    { command: 'review', format: 'json', failOn: 'low', diff: null, maxFindings: null });
});

test('config defaults enable repo context and suggested fixes, toggles work', () => {
  assert.equal(mergeConfig().features.repoContext, true);
  assert.equal(mergeConfig().features.suggestedFixes, true);
  assert.equal(mergeConfig({ features: { repoContext: false } }).features.repoContext, false);
});
