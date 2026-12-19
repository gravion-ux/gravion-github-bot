'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderDashboardHtml, generateWorkflow } = require('../src/dashboard');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('docs/dashboard.html matches the generated dashboard', () => {
  assert.equal(read('docs/dashboard.html'), renderDashboardHtml());
});

test('example caller workflow listens for slash commands', () => {
  const yaml = read('examples/gravion-bot-caller.yml');
  assert.ok(yaml.includes('issue_comment:'));
  assert.ok(yaml.includes('pull_request_target:'));
  assert.ok(yaml.includes('schedule:'));
});

test('own caller workflow listens for slash commands', () => {
  assert.ok(read('.github/workflows/gravion-bot.yml').includes('issue_comment:'));
});

test('generated workflow matches the example trigger set', () => {
  const generated = generateWorkflow();
  const example = read('examples/gravion-bot-caller.yml');
  for (const trigger of ['issues:', 'issue_comment:', 'pull_request_target:', 'workflow_run:', 'workflow_dispatch:']) {
    assert.ok(generated.includes(trigger), `generated ${trigger}`);
    assert.ok(example.includes(trigger), `example ${trigger}`);
  }
});

test('package version is 3.0.0-rc.1 and check covers new modules', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '3.0.0-rc.1');
  assert.ok(pkg.scripts.check.includes('src/commands.js'));
  assert.ok(pkg.scripts.check.includes('src/dashboard.js'));
});

test('README documents slash commands and the dashboard', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('/gravion scan'));
  assert.ok(readme.includes('/gravion sweep'));
  assert.ok(readme.includes('dashboard'));
});
