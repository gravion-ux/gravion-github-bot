'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles, addedLineTexts, RULES } = require('../src/scan');
const { isSensitivePath, redactSecrets, clampText, safeCommentText } = require('../src/security');
const { mergeConfig, LIMIT_CAPS } = require('../src/config');
const bot = require('../src/bot');

const patch = (lines) => `@@ -1,1 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`;
const file = (filename, lines, extra = {}) => ({ filename, status: 'modified', patch: patch(lines), ...extra });
const rulesOf = (lines, name = 'src/x.js') => scanFiles([file(name, lines)]).findings.map((f) => f.rule);

// --- scan rules: one positive per rule not already covered ---
test('scan flags shell command concatenation', () => {
  assert.ok(rulesOf(['exec("ls " + dir);']).includes('shell-command-concat'));
});
test('scan flags innerHTML sink', () => {
  assert.ok(rulesOf(['el.innerHTML = userHtml;']).includes('xss-sink'));
});
test('scan flags document.write sink', () => {
  assert.ok(rulesOf(['document.write(name);']).includes('xss-sink'));
});
test('scan flags insecure randomness for tokens', () => {
  assert.ok(rulesOf(['const token = Math.random().toString(36);']).includes('insecure-randomness'));
});
test('scan flags SSRF-prone fetch of request input', () => {
  assert.ok(rulesOf(['await fetch(req.query.url);']).includes('ssrf-user-url'));
});
test('scan flags Function constructor', () => {
  assert.ok(rulesOf(['const fn = new Function(code);']).includes('dynamic-code-eval'));
});
test('scan flags python verify=False', () => {
  assert.ok(rulesOf(['requests.get(url, verify=False)'], 'src/x.py').includes('tls-verification-disabled'));
});
test('scan flags hashlib md5', () => {
  assert.ok(rulesOf(['hashlib.md5(data).hexdigest()'], 'src/x.py').includes('weak-crypto'));
});
test('scan clean parameterised SQL passes', () => {
  assert.equal(scanFiles([file('src/x.js', ['db.query("SELECT * FROM t WHERE id = ?", [id]);'])]).totalFindings, 0);
});
test('scan clean textContent passes', () => {
  assert.equal(scanFiles([file('src/x.js', ['el.textContent = name;'])]).totalFindings, 0);
});
test('scan ignores removed lines in patch', () => {
  const r = scanFiles([{ filename: 'src/x.js', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-eval(old);\n+safe();' }]);
  assert.equal(r.totalFindings, 0);
});
test('scan handles missing patch and empty input', () => {
  assert.equal(scanFiles([{ filename: 'src/x.js', status: 'modified' }]).totalFindings, 0);
  assert.equal(scanFiles([]).score, 0);
  assert.equal(scanFiles(null).totalFindings, 0);
});
test('scan dedupes identical finding keys', () => {
  const r = scanFiles([file('src/x.js', ['eval(a); eval(b);'])]);
  assert.equal(r.totalFindings, 1);
});
test('scan sorts findings by weight descending', () => {
  const r = scanFiles([file('src/x.js', ['el.innerHTML = x;', "const api_key = 'supersecretvalue123';"])]);
  assert.ok(r.findings[0].weight >= r.findings[1].weight);
});
test('every scan rule has id, severity, weight, title and advice', () => {
  for (const rule of RULES) {
    assert.ok(rule.id && rule.severity && rule.weight > 0 && rule.title && rule.advice, rule.id);
  }
});
test('addedLineTexts handles multiple hunks and empty patch', () => {
  const out = addedLineTexts('@@ -1,1 +1,1 @@\n+a\n@@ -10,1 +20,1 @@\n+b');
  assert.deepEqual(out, [{ line: 1, text: 'a' }, { line: 20, text: 'b' }]);
  assert.deepEqual(addedLineTexts(''), []);
  assert.deepEqual(addedLineTexts(null), []);
});

// --- security helpers ---
test('isSensitivePath flags env, keys and credential files', () => {
  for (const p of ['.env', 'config/.env.production', 'keys/id_rsa', 'cert.pem', 'a/b/credentials.json', 'terraform.tfstate']) {
    assert.equal(isSensitivePath(p), true, p);
  }
});
test('isSensitivePath passes normal source files', () => {
  for (const p of ['src/index.js', 'README.md', 'docs/environment.md', 'src/keyboard.js']) {
    assert.equal(isSensitivePath(p), false, p);
  }
});
test('redactSecrets removes GitHub tokens', () => {
  const out = redactSecrets('token ghp_1234567890abcdefghijklmnopqrstuv end');
  assert.ok(!out.includes('ghp_1234'));
  assert.ok(out.includes('[REDACTED GITHUB TOKEN]'));
});
test('redactSecrets removes bearer headers', () => {
  const out = redactSecrets('Authorization: Bearer abcdefghijklmnopqrstuv');
  assert.ok(!out.includes('abcdefghijklmnopqrstuv'));
});
test('redactSecrets removes private key blocks', () => {
  const out = redactSecrets('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----');
  assert.ok(out.includes('[REDACTED PRIVATE KEY]'));
  assert.ok(!out.includes('abc'));
});
test('redactSecrets leaves ordinary text untouched', () => {
  assert.equal(redactSecrets('hello world, the token count is 3'), 'hello world, the token count is 3');
});
test('clampText truncates with a note and redacts first', () => {
  const out = clampText('x'.repeat(100), 10);
  assert.ok(out.startsWith('x'.repeat(10)));
  assert.ok(out.includes('[TRUNCATED 90 characters]'));
  assert.equal(clampText('short', 100), 'short');
});
test('safeCommentText breaks mentions and markers', () => {
  const out = safeCommentText('hi @user <!-- gravion-bot:x --> <b>');
  assert.ok(!out.includes('@user'));
  assert.ok(!out.includes('<!--'));
  assert.ok(!out.includes('<b>'));
});

// --- config merging ---
test('mergeConfig tolerates junk input', () => {
  for (const junk of [null, undefined, 'x', 42, []]) {
    assert.equal(mergeConfig(junk).features.welcomes, true);
  }
});
test('mergeConfig clamps every limit to its cap', () => {
  const limits = {};
  for (const key of Object.keys(LIMIT_CAPS)) limits[key] = 999999;
  const config = mergeConfig({ limits });
  for (const [key, cap] of Object.entries(LIMIT_CAPS)) assert.equal(config.limits[key], cap, key);
});
test('mergeConfig review toggles only accept booleans', () => {
  assert.equal(mergeConfig({ review: { verifyFindings: false } }).review.verifyFindings, false);
  assert.equal(mergeConfig({ review: { verifyFindings: 'no' } }).review.verifyFindings, true);
});

// --- bot helpers ---
test('sizeLabel buckets by total changed lines', () => {
  assert.equal(bot.sizeLabel(5, 5).name, 'size/XS');
  assert.equal(bot.sizeLabel(50, 50).name, 'size/S');
  assert.equal(bot.sizeLabel(300, 200).name, 'size/M');
  assert.equal(bot.sizeLabel(600, 400).name, 'size/L');
  assert.equal(bot.sizeLabel(2000, 0).name, 'size/XL');
  assert.equal(bot.sizeLabel(undefined, undefined).name, 'size/XS');
});
test('labelSuggestions maps keywords to labels', () => {
  assert.ok(bot.labelSuggestions('Crash on startup', '').includes('bug'));
  assert.ok(bot.labelSuggestions('Feature request: dark mode', '').includes('enhancement'));
  assert.ok(bot.labelSuggestions('README typo', '').includes('documentation'));
  assert.ok(bot.labelSuggestions('How to install?', '').includes('question'));
  assert.ok(bot.labelSuggestions('Security: auth bypass', '').includes('security'));
  assert.deepEqual(bot.labelSuggestions('hello', 'world'), []);
});
test('isSecurityIssue detects security language', () => {
  assert.equal(bot.isSecurityIssue('CVE-2026-1234 in parser', ''), true);
  assert.equal(bot.isSecurityIssue('privilege escalation via role', ''), true);
  assert.equal(bot.isSecurityIssue('button colour is wrong', ''), false);
});
test('titleKeywords drops stop words and short words', () => {
  const words = bot.titleKeywords('The export button does not download the report file');
  assert.ok(words.includes('export'));
  assert.ok(words.includes('download'));
  assert.ok(!words.includes('the'));
  assert.ok(words.length <= 5);
});
test('isStale respects the day threshold', () => {
  const now = new Date('2026-12-19T00:00:00Z');
  assert.equal(bot.isStale('2026-11-01T00:00:00Z', now, 21), true);
  assert.equal(bot.isStale('2026-12-18T00:00:00Z', now, 21), false);
  assert.equal(bot.isStale('not-a-date', now, 21), false);
});
test('shouldSkip skips bots and owner unless allowed', () => {
  assert.equal(bot.shouldSkip('dependabot[bot]', false, 'gravion-ux'), true);
  assert.equal(bot.shouldSkip('github-actions', false, 'gravion-ux'), true);
  assert.equal(bot.shouldSkip('gravion-ux', false, 'gravion-ux'), true);
  assert.equal(bot.shouldSkip('gravion-ux', true, 'gravion-ux'), false);
  assert.equal(bot.shouldSkip('contributor', false, 'gravion-ux'), false);
  assert.equal(bot.shouldSkip(null, false, 'gravion-ux'), true);
});
test('welcome bodies carry markers and checklist', () => {
  const pr = bot.welcomePrBody('newdev', true, 'o/r', { name: 'size/S', total: 42 });
  assert.ok(pr.includes('gravion-bot:welcome-pr'));
  assert.ok(pr.includes('first contribution'));
  assert.ok(pr.includes('size/S'));
  const issue = bot.welcomeIssueBody('reporter', ['bug'], 'o/r', { security: true });
  assert.ok(issue.includes('gravion-bot:welcome-issue'));
  assert.ok(issue.includes('security/advisories/new'));
});
test('merged and stale bodies carry markers', () => {
  assert.ok(bot.mergedBody('dev', 'o/r', [{ number: 9, title: 'next thing' }]).includes('#9'));
  const stale = bot.staleBody('dev', 'issue', 'o/r', new Date('2026-12-19T00:00:00Z'), 21);
  assert.ok(stale.includes('gravion-bot:stale:2026-12'));
  assert.ok(stale.includes('21 days'));
});
test('ciBody reports conclusion and short sha', () => {
  const body = bot.ciBody('abcdef1234567890', 'failure', 'https://example.invalid/run');
  assert.ok(body.includes('abcdef1'));
  assert.ok(body.includes('failure'));
});
