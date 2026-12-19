'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  COMMANDS, parseCommand, canRunCommand, helpBody, scanBody, summaryBody, staleBody, handleCommand,
} = require('../src/commands');
const { mergeConfig } = require('../src/config');

test('parseCommand reads each supported command', () => {
  for (const name of COMMANDS) assert.equal(parseCommand(`/gravion ${name}`).name, name);
});

test('parseCommand bare /gravion means help', () => {
  assert.equal(parseCommand('/gravion').name, 'help');
});

test('parseCommand is case-insensitive and trims space', () => {
  assert.equal(parseCommand('  /Gravion   SCAN  ').name, 'scan');
});

test('parseCommand finds the command on a later line', () => {
  assert.equal(parseCommand('please run this\n/gravion summary\nthanks').name, 'summary');
});

test('parseCommand ignores quoted or inline mentions', () => {
  assert.equal(parseCommand('try `/gravion scan` later'), null);
  assert.equal(parseCommand('> /gravion scan'), null);
  assert.equal(parseCommand('no command here'), null);
  assert.equal(parseCommand(''), null);
  assert.equal(parseCommand(null), null);
  assert.equal(parseCommand(42), null);
});

test('parseCommand reports unknown commands without running them', () => {
  const parsed = parseCommand('/gravion delete-everything');
  assert.equal(parsed.name, 'unknown');
});

test('parseCommand keeps bounded args', () => {
  const parsed = parseCommand(`/gravion stale ${'x'.repeat(500)}`);
  assert.equal(parsed.args.length, 200);
});

test('canRunCommand allows owner, member and collaborator', () => {
  assert.equal(canRunCommand({ user: { login: 'gravion-ux' }, author_association: 'NONE' }, 'gravion-ux'), true);
  assert.equal(canRunCommand({ user: { login: 'teammate' }, author_association: 'MEMBER' }, 'gravion-ux'), true);
  assert.equal(canRunCommand({ user: { login: 'helper' }, author_association: 'COLLABORATOR' }, 'gravion-ux'), true);
  assert.equal(canRunCommand({ user: { login: 'boss' }, author_association: 'OWNER' }, 'gravion-ux'), true);
});

test('canRunCommand denies outsiders, contributors and bots', () => {
  assert.equal(canRunCommand({ user: { login: 'driveby' }, author_association: 'NONE' }, 'gravion-ux'), false);
  assert.equal(canRunCommand({ user: { login: 'fan' }, author_association: 'CONTRIBUTOR' }, 'gravion-ux'), false);
  assert.equal(canRunCommand({ user: { login: 'ci[bot]' }, author_association: 'MEMBER' }, 'gravion-ux'), false);
  assert.equal(canRunCommand({}, 'gravion-ux'), false);
  assert.equal(canRunCommand(null, 'gravion-ux'), false);
});

test('helpBody lists every command with a marker', () => {
  const body = helpBody('gravion-ux/gravionbot');
  for (const name of COMMANDS) assert.ok(body.includes(`/gravion ${name}`), name);
  assert.ok(body.includes('gravion-bot:command:help'));
});

test('scanBody reports score and clean result', () => {
  const body = scanBody({ score: 0, totalFindings: 0, findings: [] }, 'o/r', 'abc123');
  assert.ok(body.includes('0/100'));
  assert.ok(body.includes('No deterministic security findings'));
  assert.ok(body.includes('command:scan:abc123'));
});

test('scanBody lists findings and overflow count', () => {
  const finding = { path: 'src/a.js', line: 3, severity: 'high', title: 'Dynamic code execution introduced', advice: 'Avoid eval.' };
  const body = scanBody({ score: 50, totalFindings: 4, findings: [finding] }, 'o/r', 'sha1');
  assert.ok(body.includes('src/a.js:3'));
  assert.ok(body.includes('3 more finding'));
});

test('summaryBody and staleBody carry counts and safe titles', () => {
  const summary = summaryBody({ openIssues: 2, openPullRequests: 3, stale: 1, staleDays: 21, bucket: '2026-12-19' }, 'o/r');
  assert.ok(summary.includes('Open issues: **2**'));
  assert.ok(summary.includes('Open pull requests: **3**'));
  const stale = staleBody({ bucket: '2026-12-19', list: [{ number: 7, title: 'Ping @maintainer <b>', updated_at: '2026-11-01T00:00:00Z' }] }, 'o/r', 21);
  assert.ok(stale.includes('#7'));
  assert.ok(!stale.includes('@maintainer'));
  assert.ok(staleBody({ bucket: 'x', list: [] }, 'o/r', 21).includes('Nothing is stale'));
});

function harness({ body = '/gravion help', association = 'OWNER', isPr = false, open = [], files = [] } = {}) {
  const posted = [];
  const github = {
    paginate: async (fn, params) => (fn === github.rest.issues.listForRepo ? open : files),
    rest: {
      issues: { listForRepo: async () => ({ data: open }) },
      pulls: {
        get: async () => ({ data: { head: { sha: 'deadbeef' } } }),
        listFiles: async () => ({ data: files }),
      },
    },
  };
  const context = {
    repo: { owner: 'gravion-ux', repo: 'gravionbot' },
    payload: {
      comment: { body, author_association: association, user: { login: 'gravion-ux' } },
      issue: { number: 5, pull_request: isPr ? {} : undefined },
    },
  };
  const deps = {
    now: new Date('2026-12-19T12:00:00Z'),
    postComment: async (number, marker, text) => { posted.push({ number, marker, text }); return true; },
    sweep: async () => 'sweep',
  };
  return { github, context, deps, posted };
}

test('handleCommand help posts the command list', async () => {
  const h = harness();
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-help');
  assert.equal(h.posted.length, 1);
  assert.ok(h.posted[0].text.includes('/gravion scan'));
});

test('handleCommand denies non-maintainers silently', async () => {
  const h = harness({ body: '/gravion sweep', association: 'NONE' });
  h.context.payload.comment.user.login = 'driveby';
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-denied');
  assert.equal(h.posted.length, 0);
});

test('handleCommand ignores comments without a command', async () => {
  const h = harness({ body: 'nice work!' });
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-none');
  assert.equal(h.posted.length, 0);
});

test('handleCommand scan on an issue explains it needs a PR', async () => {
  const h = harness({ body: '/gravion scan', isPr: false });
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-scan-not-pr');
  assert.ok(h.posted[0].text.includes('works on a pull request'));
});

test('handleCommand scan on a PR scores added lines', async () => {
  const files = [{ filename: 'src/a.js', status: 'modified', patch: '@@ -1,1 +1,1 @@\n+eval(input);' }];
  const h = harness({ body: '/gravion scan', isPr: true, files });
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-scan');
  assert.ok(h.posted[0].text.includes('25/100'));
  assert.ok(h.posted[0].marker.includes('deadbeef'));
});

test('handleCommand sweep runs the sweep then confirms', async () => {
  const h = harness({ body: '/gravion sweep' });
  let swept = false;
  h.deps.sweep = async () => { swept = true; };
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-sweep');
  assert.equal(swept, true);
  assert.ok(h.posted[0].text.includes('Sweep complete'));
});

test('handleCommand summary counts issues, PRs and stale items', async () => {
  const open = [
    { number: 1, title: 'old issue', updated_at: '2026-10-01T00:00:00Z' },
    { number: 2, title: 'fresh issue', updated_at: '2026-12-18T00:00:00Z' },
    { number: 3, title: 'a pr', updated_at: '2026-12-18T00:00:00Z', pull_request: {} },
  ];
  const h = harness({ body: '/gravion summary', open });
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-summary');
  assert.ok(h.posted[0].text.includes('Open issues: **2**'));
  assert.ok(h.posted[0].text.includes('Open pull requests: **1**'));
  assert.ok(h.posted[0].text.includes('Stale open items (no update in 21+ days): **1**'));
});

test('handleCommand stale lists only stale items', async () => {
  const open = [
    { number: 1, title: 'old issue', updated_at: '2026-10-01T00:00:00Z' },
    { number: 2, title: 'fresh issue', updated_at: '2026-12-18T00:00:00Z' },
  ];
  const h = harness({ body: '/gravion stale', open });
  assert.equal(await handleCommand(h, mergeConfig(), h.deps), 'command-stale');
  assert.ok(h.posted[0].text.includes('#1 old issue'));
  assert.ok(!h.posted[0].text.includes('fresh issue'));
});

test('config feature toggle for commands defaults on and can disable', () => {
  assert.equal(mergeConfig().features.commands, true);
  assert.equal(mergeConfig({ features: { commands: false } }).features.commands, false);
});
