'use strict';

// Slash commands: a maintainer types `/gravion <command>` in an issue or PR
// comment. Only OWNER / MEMBER / COLLABORATOR associations may run commands,
// so drive-by comments can never trigger sweeps or scans. Contributor code
// is never executed; scan reads diff text through the GitHub API only.

const { scanFiles } = require('./scan');
const { safeCommentText } = require('./security');
const { buildDigest } = require('./digest');
const { repoHealth } = require('./automation');

const COMMANDS = Object.freeze(['scan', 'sweep', 'summary', 'stale', 'digest', 'health', 'help']);
const ALLOWED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const COMMAND_MARKER = (name, key) => `<!-- gravion-bot:command:${name}:${key} -->`;

function parseCommand(body) {
  if (typeof body !== 'string') return null;
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    const match = line.match(/^\/gravion(?:\s+([a-z][a-z-]*))?(?:\s+(.*))?$/i);
    if (!match) continue;
    const name = (match[1] || 'help').toLowerCase();
    if (!COMMANDS.includes(name)) return { name: 'unknown', requested: name, args: '' };
    return { name, args: (match[2] || '').trim().slice(0, 200) };
  }
  return null;
}

function canRunCommand(comment, repositoryOwner) {
  if (!comment?.user?.login) return false;
  if (comment.user.login.endsWith('[bot]')) return false;
  if (comment.user.login === repositoryOwner) return true;
  return ALLOWED_ASSOCIATIONS.has(String(comment.author_association || '').toUpperCase());
}

function helpBody(repo) {
  return [
    COMMAND_MARKER('help', 'v1'),
    '## Gravion Bot commands',
    '',
    'Maintainers can run these in any issue or pull request comment:',
    '',
    '- `/gravion scan` — deterministic security scan of this pull request (added lines only, score 0-100)',
    '- `/gravion sweep` — run the welcome / label / stale-reminder sweep now',
    '- `/gravion summary` — open issue and pull request counts, including stale items',
    '- `/gravion stale` — list the stalest open items',
    '- `/gravion digest` — weekly digest summary, posted here on demand',
    '- `/gravion health` — repository health score and its inputs',
    '- `/gravion help` — this list',
    '',
    `— Gravion Bot, an automated helper for ${repo}`,
  ].join('\n');
}

function scanBody(result, repo, sha) {
  const lines = [
    COMMAND_MARKER('scan', sha || 'unknown'),
    '## Gravion security scan',
    '',
    `Risk score: **${result.score}/100** · findings: **${result.totalFindings}** (added lines only, deterministic rules, no code executed)`,
  ];
  if (!result.findings.length) {
    lines.push('', 'No deterministic security findings on the added lines. This is a pattern scan, not a full audit.');
  } else {
    lines.push('');
    for (const finding of result.findings) {
      lines.push(`- **${finding.severity}** \`${safeCommentText(finding.path, 160)}:${finding.line}\` — ${finding.title}. ${finding.advice}`);
    }
    if (result.totalFindings > result.findings.length) {
      lines.push('', `…and ${result.totalFindings - result.findings.length} more finding(s) not shown.`);
    }
  }
  lines.push('', `— Gravion Bot, an automated helper for ${repo}`);
  return lines.join('\n');
}

function summaryBody(stats, repo) {
  return [
    COMMAND_MARKER('summary', stats.bucket),
    '## Gravion repository summary',
    '',
    `- Open issues: **${stats.openIssues}**`,
    `- Open pull requests: **${stats.openPullRequests}**`,
    `- Stale open items (no update in ${stats.staleDays}+ days): **${stats.stale}**`,
    '',
    `— Gravion Bot, an automated helper for ${repo}`,
  ].join('\n');
}

function staleBody(items, repo, staleDays) {
  const lines = [
    COMMAND_MARKER('stale', items.bucket),
    `## Stale open items (${staleDays}+ days without an update)`,
    '',
  ];
  if (!items.list.length) lines.push('Nothing is stale right now. 🎉');
  for (const item of items.list) {
    lines.push(`- #${item.number} ${safeCommentText(item.title, 140)} — last updated ${String(item.updated_at || '').slice(0, 10)}`);
  }
  lines.push('', `— Gravion Bot, an automated helper for ${repo}`);
  return lines.join('\n');
}

function bucketOf(now) {
  return now.toISOString().slice(0, 10);
}

async function handleCommand({ github, context, core = { info() {}, warning() {} } }, config, deps = {}) {
  const { owner, repo } = context.repo;
  const repoName = `${owner}/${repo}`;
  const payload = context.payload || {};
  const comment = payload.comment;
  const issue = payload.issue;
  if (!comment || !issue?.number) return 'command-no-issue';
  const parsed = parseCommand(comment.body);
  if (!parsed) return 'command-none';
  if (!canRunCommand(comment, owner)) {
    core.info(JSON.stringify({ event: 'command_denied', command: parsed.name, actor: comment.user?.login || null }));
    return 'command-denied';
  }
  const post = deps.postComment;
  const now = deps.now || new Date();
  const staleDays = config?.limits?.staleDays || 21;
  const isStaleItem = deps.isStale || ((updatedAt) => {
    const updated = new Date(updatedAt).getTime();
    return Number.isFinite(updated) && now.getTime() - updated >= staleDays * 24 * 60 * 60 * 1000;
  });

  if (parsed.name === 'help' || parsed.name === 'unknown') {
    await post(issue.number, COMMAND_MARKER('help', 'v1'), helpBody(repoName));
    return 'command-help';
  }

  if (parsed.name === 'scan') {
    if (!issue.pull_request) {
      await post(issue.number, COMMAND_MARKER('scan', 'not-a-pr'), [
        COMMAND_MARKER('scan', 'not-a-pr'),
        '`/gravion scan` works on a pull request — it scans the added lines of the diff. Open the pull request and run it there.',
        '',
        `— Gravion Bot, an automated helper for ${repoName}`,
      ].join('\n'));
      return 'command-scan-not-pr';
    }
    const pr = await github.rest.pulls.get({ owner, repo, pull_number: issue.number });
    const sha = pr.data?.head?.sha || 'unknown';
    const files = await github.paginate(github.rest.pulls.listFiles, {
      owner, repo, pull_number: issue.number, per_page: 100,
    });
    const result = scanFiles(files.slice(0, config?.limits?.maxReviewFiles || 30), {
      maxFindings: config?.limits?.maxInlineFindings || 8,
    });
    await post(issue.number, COMMAND_MARKER('scan', sha), scanBody(result, repoName, sha));
    core.info(JSON.stringify({ event: 'command_scan', pr: issue.number, score: result.score, findings: result.totalFindings }));
    return 'command-scan';
  }

  if (parsed.name === 'sweep') {
    if (typeof deps.sweep !== 'function') return 'command-sweep-unavailable';
    await deps.sweep();
    await post(issue.number, COMMAND_MARKER('sweep', bucketOf(now)), [
      COMMAND_MARKER('sweep', bucketOf(now)),
      'Sweep complete — welcomes, size labels and stale reminders were processed within the configured caps.',
      '',
      `— Gravion Bot, an automated helper for ${repoName}`,
    ].join('\n'));
    return 'command-sweep';
  }

  // summary + stale share one open-items listing.
  const open = await github.paginate(github.rest.issues.listForRepo, {
    owner, repo, state: 'open', sort: 'updated', direction: 'asc', per_page: 100,
  });
  const staleItems = open.filter((item) => isStaleItem(item.updated_at));

  if (parsed.name === 'summary') {
    const stats = {
      openIssues: open.filter((item) => !item.pull_request).length,
      openPullRequests: open.filter((item) => item.pull_request).length,
      stale: staleItems.length,
      staleDays,
      bucket: bucketOf(now),
    };
    await post(issue.number, COMMAND_MARKER('summary', stats.bucket), summaryBody(stats, repoName));
    return 'command-summary';
  }

  if (parsed.name === 'digest') {
    const built = buildDigest({ issues: open.filter((i) => !i.pull_request),
      prs: open.filter((i) => i.pull_request), now, staleDays });
    await post(issue.number, COMMAND_MARKER('digest', built.week), built.body);
    return 'command-digest';
  }

  if (parsed.name === 'health') {
    const health = repoHealth({ openIssues: open.filter((i) => !i.pull_request).length,
      openPrs: open.filter((i) => i.pull_request).length, staleItems: staleItems.length });
    await post(issue.number, COMMAND_MARKER('health', bucketOf(now)), [
      COMMAND_MARKER('health', bucketOf(now)),
      '## Gravion repository health',
      '',
      `Score: **${health.score}/100 (${health.grade})** — open issues ${open.filter((i) => !i.pull_request).length}, ` +
        `open PRs ${open.filter((i) => i.pull_request).length}, stale ${staleItems.length}.`,
      '',
      `— Gravion Bot, an automated helper for ${repoName}`,
    ].join('\n'));
    return 'command-health';
  }

  if (parsed.name === 'stale') {
    const list = staleItems.slice(0, 10).map((item) => ({
      number: item.number, title: item.title, updated_at: item.updated_at,
    }));
    await post(issue.number, COMMAND_MARKER('stale', bucketOf(now)), staleBody({ list, bucket: bucketOf(now) }, repoName, staleDays));
    return 'command-stale';
  }

  return 'command-none';
}

module.exports = {
  COMMANDS, ALLOWED_ASSOCIATIONS, COMMAND_MARKER,
  parseCommand, canRunCommand, helpBody, scanBody, summaryBody, staleBody, bucketOf, handleCommand,
};
