'use strict';

// Dashboard helpers: build a validated .gravion.json config and a caller
// workflow from plain options, and render a standalone config-builder page.
// Everything here is pure string/object work — no network, no execution.

const { mergeConfig, DEFAULT_CONFIG } = require('./config');

const FEATURE_LABELS = Object.freeze({
  welcomes: 'Welcome comments for issues and pull requests',
  labels: 'Automatic labels (triage suggestions + PR size)',
  staleReminders: 'Stale reminders after inactivity',
  aiIssueTriage: 'AI issue triage (optional, needs an API key)',
  aiPullRequestReview: 'AI pull request review (optional, needs an API key)',
  ciDiagnosis: 'CI failure reports on pull requests',
  securityScan: 'Deterministic security scan of added lines',
  commands: 'Maintainer slash commands (/gravion …)',
  dependencySummaries: 'Dependency PR summaries',
  mergeConflictNotices: 'Merge conflict notifications',
  repoHealth: 'Repository health reports',
  duplicateIssueHints: 'Duplicate issue hints',
  discussions: 'GitHub Discussions welcome',
  reviewCoverage: 'PR review coverage reports',
  repoContext: 'Repo-context review (imports, callers, history)',
  suggestedFixes: 'One-click suggested fixes on findings',
  customRules: 'Custom review rules from .gravion.json',
  repoIndex: 'Full repo index + blast radius on PR reviews',
  weeklyDigest: 'Weekly maintainer digest issue (one per week)',
  pathLabels: 'Path-based PR labels (documentation/tests/ci/dependencies/security, existing labels only)',
  reviewerSuggestions: 'CODEOWNERS reviewer suggestions + review requests',
});

const DEFAULT_SCHEDULE = '17,47 * * * *';
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const SAFE_CRON = /^[\d*/,\- ]{5,60}$/;

function buildConfig(options = {}) {
  const input = { features: {}, limits: {}, review: {} };
  for (const key of Object.keys(DEFAULT_CONFIG.features)) {
    if (typeof options.features?.[key] === 'boolean') input.features[key] = options.features[key];
  }
  for (const key of Object.keys(DEFAULT_CONFIG.limits)) {
    const value = options.limits?.[key];
    if (Number.isInteger(value) && value > 0) input.limits[key] = value;
  }
  if (typeof options.review?.minimumConfidence === 'number') {
    input.review.minimumConfidence = options.review.minimumConfidence;
  }
  if (typeof options.review?.verifyFindings === 'boolean') input.review.verifyFindings = options.review.verifyFindings;
  if (typeof options.review?.includeLowSeverity === 'boolean') {
    input.review.includeLowSeverity = options.review.includeLowSeverity;
  }
  if (['fast','balanced','deep','security'].includes(options.review?.profile)) {
    input.review.profile = options.review.profile;
  }
  if (typeof options.dryRun === 'boolean') input.dryRun = options.dryRun;
  return mergeConfig(input);
}

function configJson(options = {}) {
  return `${JSON.stringify(buildConfig(options), null, 2)}\n`;
}

function safeRef(ref) {
  const value = String(ref || 'v3').trim();
  return SAFE_REF.test(value) && !value.includes('..') ? value : 'v3';
}

function safeSchedule(schedule) {
  const value = String(schedule || DEFAULT_SCHEDULE).trim();
  const fields = value.split(/\s+/);
  return SAFE_CRON.test(value) && fields.length === 5 ? value : DEFAULT_SCHEDULE;
}

function generateWorkflow(options = {}) {
  const ref = safeRef(options.ref);
  const schedule = safeSchedule(options.schedule);
  const ai = options.ai === true;
  const config = buildConfig(options);
  const discussions = config.features.discussions;
  const lines = [
    'name: Gravion Bot',
    '',
    'on:',
    '  issues:',
    '    types: [opened]',
    '  issue_comment:',
    '    types: [created]',
    '  pull_request_target:',
    '    types: [opened, reopened, synchronize, closed]',
    '  workflow_run:',
    '    workflows: [CI]',
    '    types: [completed]',
    '  schedule:',
    `    - cron: '${schedule}'`,
    '  workflow_dispatch:',
    ...(discussions ? ['  discussion:', '    types: [created]'] : []),
    '',
    'permissions:',
    '  contents: read',
    '  issues: write',
    '  pull-requests: write',
    '  actions: read',
    ...(discussions ? ['  discussions: write'] : []),
    '',
    'concurrency:',
    '  group: gravion-bot-${{ github.event_name }}-${{ github.event.issue.number || github.event.pull_request.number || github.ref }}',
    '  cancel-in-progress: false',
    '',
    'jobs:',
    '  gravion-bot:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 10',
    '    steps:',
    `      - uses: gravion-ux/gravionbot@${ref}`,
  ];
  if (ai) {
    lines.push(
      '        with:',
      '          ai-api-key: ${{ secrets.GRAVION_AI_API_KEY }}',
      '          ai-model: ${{ vars.GRAVION_AI_MODEL }}',
      '          ai-verifier-model: ${{ vars.GRAVION_AI_VERIFIER_MODEL }}',
      '          ai-api-base-url: ${{ vars.GRAVION_AI_API_BASE_URL }}',
    );
  }
  return `${lines.join('\n')}\n`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function healthOverview(stats = {}) {
  const { repoHealth, reviewCoverage } = require('./automation');
  const health = repoHealth(stats);
  const coverage = reviewCoverage(stats.prs || []);
  const rows = [
    ['Repository health', `${health.score}/100 (${health.grade})`],
    ['Security scan findings', String(stats.scanFindings ?? 0)],
    ['AI review findings', String(stats.reviewFindings ?? 0)],
    ['CI failures', String(stats.ciFailures ?? 0)],
    ['Review coverage', `${coverage.percent}% (${coverage.reviewed}/${coverage.total})`],
    ['Provider status', stats.providerConfigured ? 'configured' : 'not configured (deterministic mode)'],
  ];
  return `<section><h2>Repository overview</h2><table>${rows.map(([k,v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}</table></section>`;
}
function renderDashboardHtml(options = {}) {
  const config = buildConfig(options);
  const featureRows = Object.entries(FEATURE_LABELS).map(([key, label]) => [
    '      <label class="row">',
    `        <input type="checkbox" data-feature="${key}"${config.features[key] ? ' checked' : ''}>`,
    `        <span>${escapeHtml(label)}</span>`,
    '      </label>',
  ].join('\n')).join('\n');
  const limitRows = Object.entries(config.limits).map(([key, value]) => [
    '      <label class="row">',
    `        <span>${escapeHtml(key)}</span>`,
    `        <input type="number" min="1" data-limit="${key}" value="${value}">`,
    '      </label>',
  ].join('\n')).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gravion Bot — config builder</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 880px; padding: 0 1rem; line-height: 1.5; }
  .row { display: flex; gap: .6rem; align-items: center; justify-content: space-between; padding: .35rem 0; }
  .row input[type="number"] { width: 7rem; }
  pre { background: #0d1117; color: #e6edf3; padding: 1rem; overflow-x: auto; border-radius: 8px; }
  button { padding: .5rem 1rem; border-radius: 8px; cursor: pointer; }
  fieldset { border: 1px solid #8884; border-radius: 8px; margin: 1rem 0; }
</style>
</head>
<body>
<h1>Gravion Bot — config builder</h1>
<p>Pick features and limits, then copy <code>.gravion.json</code> into your repository root
and the workflow into <code>.github/workflows/gravion-bot.yml</code>. Nothing leaves this page.</p>
<fieldset><legend>Features</legend>
${featureRows}
      <label class="row"><input type="checkbox" id="dryRun"${config.dryRun ? ' checked' : ''}><span>Dry run (report intended comments, post nothing)</span></label>
      <label class="row"><input type="checkbox" id="ai"><span>Include optional AI inputs in the workflow</span></label>
</fieldset>
<fieldset><legend>Review profile</legend>
      <label class="row"><span>Profile (fast / balanced / deep / security)</span>
      <select id="profile">${['fast','balanced','deep','security'].map((n) => `<option value="${n}"${config.review.profile === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
</fieldset>
<fieldset><legend>Limits</legend>
${limitRows}
</fieldset>
<h2>.gravion.json</h2>
<pre id="configOut"></pre>
<button id="copyConfig" type="button">Copy config</button>
<h2>.github/workflows/gravion-bot.yml</h2>
<pre id="workflowOut"></pre>
<button id="copyWorkflow" type="button">Copy workflow</button>
<script>
const DEFAULTS = ${JSON.stringify(config)};
function collect() {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  document.querySelectorAll('[data-feature]').forEach((el) => { config.features[el.dataset.feature] = el.checked; });
  document.querySelectorAll('[data-limit]').forEach((el) => {
    const value = parseInt(el.value, 10);
    if (Number.isInteger(value) && value > 0) config.limits[el.dataset.limit] = value;
  });
  config.dryRun = document.getElementById('dryRun').checked;
  config.review.profile = document.getElementById('profile').value;
  return config;
}
function workflow(ai) {
  const lines = ${JSON.stringify(generateWorkflow({}).split('\n'))};
  if (!ai) return lines.join('\\n');
  return lines.concat([
    '        with:',
    '          ai-api-key: ' + '$' + '{{ secrets.GRAVION_AI_API_KEY }}',
    '          ai-model: ' + '$' + '{{ vars.GRAVION_AI_MODEL }}',
    '          ai-verifier-model: ' + '$' + '{{ vars.GRAVION_AI_VERIFIER_MODEL }}',
    '          ai-api-base-url: ' + '$' + '{{ vars.GRAVION_AI_API_BASE_URL }}',
    '',
  ]).join('\\n');
}
function render() {
  document.getElementById('configOut').textContent = JSON.stringify(collect(), null, 2) + '\\n';
  document.getElementById('workflowOut').textContent = workflow(document.getElementById('ai').checked);
}
document.addEventListener('input', render);
document.getElementById('copyConfig').addEventListener('click', () => navigator.clipboard.writeText(document.getElementById('configOut').textContent));
document.getElementById('copyWorkflow').addEventListener('click', () => navigator.clipboard.writeText(document.getElementById('workflowOut').textContent));
render();
</script>
</body>
</html>
`;
}

function validateWorkflowYaml(text) {
  const errors = [];
  const value = String(text || '');
  if (!value.endsWith('\n')) errors.push('missing trailing newline');
  if (/\t/.test(value)) errors.push('tabs are not valid YAML indentation');
  if (!/^name: /m.test(value)) errors.push('missing name');
  if (!/^on:/m.test(value)) errors.push('missing on trigger');
  if (!/^permissions:/m.test(value)) errors.push('missing permissions block');
  if (/permissions:\s*\n\s*write-all/.test(value)) errors.push('write-all permission is not least-privilege');
  if (/uses:\s*\S+@(main|master)\b/.test(value)) errors.push('action ref must be pinned, not a moving branch');
  if (/discussion:/.test(value) && !/discussions: write/.test(value)) errors.push('discussion trigger without discussions: write permission');
  for (const line of value.split('\n')) {
    if (/^ +\S/.test(line) && (line.match(/^ +/)[0].length % 2 !== 0)) errors.push(`odd indentation: ${line.trim().slice(0, 60)}`);
  }
  return { ok: errors.length === 0, errors };
}
module.exports = { validateWorkflowYaml,
  FEATURE_LABELS, DEFAULT_SCHEDULE,
  buildConfig, configJson, safeRef, safeSchedule, generateWorkflow, escapeHtml, renderDashboardHtml, healthOverview,
};
