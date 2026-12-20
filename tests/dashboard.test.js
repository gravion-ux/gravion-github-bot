'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  FEATURE_LABELS, buildConfig, configJson, safeRef, safeSchedule,
  generateWorkflow, escapeHtml, renderDashboardHtml,
} = require('../src/dashboard');
const { DEFAULT_CONFIG } = require('../src/config');

test('buildConfig returns defaults with no options', () => {
  const config = buildConfig();
  assert.equal(config.features.welcomes, true);
  assert.equal(config.features.commands, true);
  assert.equal(config.dryRun, false);
  assert.equal(config.limits.staleDays, DEFAULT_CONFIG.limits.staleDays);
});

test('buildConfig applies feature toggles', () => {
  const config = buildConfig({ features: { welcomes: false, aiPullRequestReview: false } });
  assert.equal(config.features.welcomes, false);
  assert.equal(config.features.aiPullRequestReview, false);
  assert.equal(config.features.labels, true);
});

test('buildConfig ignores unknown and non-boolean features', () => {
  const config = buildConfig({ features: { nope: false, welcomes: 'yes' } });
  assert.equal(config.features.welcomes, true);
  assert.equal('nope' in config.features, false);
});

test('buildConfig clamps limits to hard caps', () => {
  const config = buildConfig({ limits: { maxCommentsPerRun: 9999, staleDays: 9999 } });
  assert.equal(config.limits.maxCommentsPerRun, 50);
  assert.equal(config.limits.staleDays, 365);
});

test('buildConfig rejects invalid limits', () => {
  const config = buildConfig({ limits: { staleDays: 0, maxSweepItems: -3, maxReviewFiles: 2.5 } });
  assert.equal(config.limits.staleDays, DEFAULT_CONFIG.limits.staleDays);
  assert.equal(config.limits.maxSweepItems, DEFAULT_CONFIG.limits.maxSweepItems);
  assert.equal(config.limits.maxReviewFiles, DEFAULT_CONFIG.limits.maxReviewFiles);
});

test('buildConfig clamps review confidence into 0..1', () => {
  assert.equal(buildConfig({ review: { minimumConfidence: 7 } }).review.minimumConfidence, 1);
  assert.equal(buildConfig({ review: { minimumConfidence: -2 } }).review.minimumConfidence, 0);
  assert.equal(buildConfig({ review: { minimumConfidence: 0.5 } }).review.minimumConfidence, 0.5);
});

test('buildConfig honours dryRun only as a boolean', () => {
  assert.equal(buildConfig({ dryRun: true }).dryRun, true);
  assert.equal(buildConfig({ dryRun: 'true' }).dryRun, false);
});

test('configJson is valid pretty JSON with trailing newline', () => {
  const text = configJson({ features: { labels: false } });
  assert.ok(text.endsWith('\n'));
  assert.equal(JSON.parse(text).features.labels, false);
});

test('safeRef accepts tags, branches and SHAs', () => {
  assert.equal(safeRef('v2.2.0'), 'v2.2.0');
  assert.equal(safeRef('feat/commands'), 'feat/commands');
  assert.equal(safeRef('f6b07a25cc21f6a48a24c017a8f1971b0ceb6231'), 'f6b07a25cc21f6a48a24c017a8f1971b0ceb6231');
});

test('safeRef rejects injection attempts', () => {
  assert.equal(safeRef('v2\n  - run: evil'), 'v3');
  assert.equal(safeRef('../etc'), 'v3');
  assert.equal(safeRef(''), 'v3');
  assert.equal(safeRef(null), 'v3');
});

test('safeSchedule accepts five-field cron', () => {
  assert.equal(safeSchedule('0 9 * * 1'), '0 9 * * 1');
  assert.equal(safeSchedule('*/30 * * * *'), '*/30 * * * *');
});

test('safeSchedule rejects anything else', () => {
  assert.equal(safeSchedule('every day'), '17,47 * * * *');
  assert.equal(safeSchedule('* * * *'), '17,47 * * * *');
  assert.equal(safeSchedule('0 9 * * *\n  - run: evil'), '17,47 * * * *');
});

test('generateWorkflow includes every trigger the bot handles', () => {
  const yaml = generateWorkflow();
  for (const trigger of ['issues:', 'issue_comment:', 'pull_request_target:', 'workflow_run:', 'schedule:', 'workflow_dispatch:']) {
    assert.ok(yaml.includes(trigger), trigger);
  }
});

test('generateWorkflow pins least-privilege permissions', () => {
  const yaml = generateWorkflow();
  assert.ok(yaml.includes('contents: read'));
  assert.ok(yaml.includes('issues: write'));
  assert.ok(yaml.includes('pull-requests: write'));
  assert.ok(!yaml.includes('contents: write'));
});

test('generateWorkflow uses the requested ref and schedule', () => {
  const yaml = generateWorkflow({ ref: 'v2.2.0', schedule: '0 9 * * 1' });
  assert.ok(yaml.includes('gravion-ux/gravionbot@v2.2.0'));
  assert.ok(yaml.includes("cron: '0 9 * * 1'"));
});

test('generateWorkflow omits AI inputs by default, adds them on request', () => {
  assert.ok(!generateWorkflow().includes('ai-api-key'));
  const yaml = generateWorkflow({ ai: true });
  assert.ok(yaml.includes('ai-api-key: ${{ secrets.GRAVION_AI_API_KEY }}'));
  assert.ok(yaml.includes('ai-model: ${{ vars.GRAVION_AI_MODEL }}'));
});

test('generateWorkflow never embeds a raw secret value', () => {
  const yaml = generateWorkflow({ ai: true, ref: 'v2' });
  assert.ok(!/sk-[A-Za-z0-9]/.test(yaml));
  assert.ok(yaml.includes('secrets.'));
});

test('escapeHtml neutralises markup', () => {
  assert.equal(escapeHtml('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');
  assert.equal(escapeHtml(null), '');
});

test('renderDashboardHtml is a standalone page with every feature', () => {
  const html = renderDashboardHtml();
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  for (const key of Object.keys(FEATURE_LABELS)) assert.ok(html.includes(`data-feature="${key}"`), key);
  assert.ok(html.includes('.gravion.json'));
  assert.ok(html.includes('gravion-bot.yml'));
});

test('renderDashboardHtml reflects supplied config state', () => {
  const html = renderDashboardHtml({ features: { welcomes: false }, dryRun: true, limits: { staleDays: 7 } });
  assert.ok(html.includes('data-feature="welcomes">'));
  assert.ok(html.includes('id="dryRun" checked'));
  assert.ok(html.includes('data-limit="staleDays" value="7"'));
});

test('renderDashboardHtml has copy buttons and live render script', () => {
  const html = renderDashboardHtml();
  assert.ok(html.includes('id="copyConfig"'));
  assert.ok(html.includes('id="copyWorkflow"'));
  assert.ok(html.includes('navigator.clipboard'));
});

test('feature labels cover every config feature', () => {
  assert.deepEqual(Object.keys(FEATURE_LABELS).sort(), Object.keys(DEFAULT_CONFIG.features).sort());
});
