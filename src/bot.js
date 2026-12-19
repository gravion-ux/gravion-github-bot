'use strict';

// Gravion Bot — community helper for Priyanshu Kumar Thakur's repositories.
// Runs only through GitHub Actions. It comments and labels; it never checks
// out or executes contributor code.

const OWNER = 'gravion-ux';
const MARKERS = {
  welcomePr: '<!-- gravion-bot:welcome-pr -->',
  welcomeIssue: '<!-- gravion-bot:welcome-issue -->',
  merged: '<!-- gravion-bot:merged -->',
  ci: (sha) => `<!-- gravion-bot:ci:${sha} -->`,
  stale: (bucket) => `<!-- gravion-bot:stale:${bucket} -->`,
};
const STALE_DAYS = 21;
const SIZE_LABELS = [
  { max: 10, name: 'size/XS', color: '3CBF00', description: 'Extra small pull request (10 lines or fewer)' },
  { max: 100, name: 'size/S', color: '5D9801', description: 'Small pull request (11-100 lines)' },
  { max: 500, name: 'size/M', color: '7F7203', description: 'Medium pull request (101-500 lines)' },
  { max: 1000, name: 'size/L', color: 'A14C05', description: 'Large pull request (501-1000 lines)' },
  { max: Infinity, name: 'size/XL', color: 'C32607', description: 'Extra large pull request (over 1000 lines)' },
];

function sizeLabel(additions, deletions) {
  const total = (additions || 0) + (deletions || 0);
  return SIZE_LABELS.find((l) => total <= l.max);
}

function isSecurityIssue(title, body) {
  return /\b(security|vulnerab|exploit|cve|privilege escalation|auth bypass)\b/i.test(`${title || ''}\n${body || ''}`);
}

function titleKeywords(title) {
  const stop = new Set(['the','and','for','with','when','this','that','from','into','does','not','bug','issue','error','fix','add','support']);
  return [...new Set((title || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 3 && !stop.has(w)))].slice(0, 5);
}

function staleBucket(date) {
  return date.toISOString().slice(0, 7); // one gentle reminder per month at most
}

function isStale(updatedAt, now) {
  return now.getTime() - new Date(updatedAt).getTime() >= STALE_DAYS * 24 * 60 * 60 * 1000;
}

function isBotActor(actor) {
  return !actor || actor.endsWith('[bot]') || actor === 'github-actions';
}

function shouldSkip(actor, allowOwner) {
  if (isBotActor(actor)) return true;
  if (actor === OWNER && !allowOwner) return true;
  return false;
}

function labelSuggestions(title, body) {
  const text = `${title || ''}\n${body || ''}`.toLowerCase();
  const out = [];
  if (/\b(bug|error|crash|fail|broken|exception)\b/.test(text)) out.push('bug');
  if (/\b(feature|request|enhancement|add support)\b/.test(text)) out.push('enhancement');
  if (/\b(doc|docs|readme|documentation|typo)\b/.test(text)) out.push('documentation');
  if (/\b(question|how to|help|usage)\b/.test(text)) out.push('question');
  if (/\b(security|vulnerab|exploit|cve)\b/.test(text)) out.push('security');
  return out;
}

function welcomePrBody(user, firstTime, repo, size) {
  const lines = [
    MARKERS.welcomePr,
    `Namaste @${user}, and thank you for opening this pull request${firstTime ? ' — welcome to Gravion, this looks like your first contribution here 🎉' : ''}.`,
    '',
    'A maintainer will review it soon. A quick checklist that speeds review up:',
    '- [ ] The change is described clearly (what and why)',
    '- [ ] Checks pass, or a failure is explained',
    '- [ ] Tests cover the change where the project has tests',
  ];
  if (size) lines.push('', `Size: **${size.name}** (${size.total} changed lines).${size.name === 'size/XL' ? ' Large pull requests are easier to review split into smaller pieces, if that is practical.' : ''}`);
  if (firstTime) lines.push('', 'New here? Small, focused pull requests get merged fastest. Questions are welcome on this thread.');
  lines.push('', `— Gravion Bot, an automated helper for ${repo} (maintained by Priyanshu Kumar Thakur)`);
  return lines.join('\n');
}

function welcomeIssueBody(user, labels, repo, extras = {}) {
  const lines = [
    MARKERS.welcomeIssue,
    `Namaste @${user}, and thank you for opening this issue.`,
    '',
    labels.length
      ? `Suggested label${labels.length > 1 ? 's' : ''}: ${labels.map((l) => `\`${l}\``).join(', ')}.`
      : 'A maintainer will triage it soon. Steps to reproduce and version details help a lot.',
  ];
  if (extras.similar && extras.similar.length) {
    lines.push('', 'Possibly related earlier issues (worth a quick check for duplicates):');
    for (const it of extras.similar) lines.push(`- #${it.number} ${it.title}`);
  }
  if (extras.security) {
    lines.push('', '🔒 This looks security-related. Please do not post exploit details, credentials, or other users\' data in a public issue.',
      `Report it privately instead: https://github.com/${repo}/security/advisories/new — a maintainer will respond there. Thank you for disclosing responsibly.`);
  } else {
    lines.push('', 'For security reports, please use private disclosure instead of a public issue where the repository provides it.');
  }
  lines.push('', `— Gravion Bot, an automated helper for ${repo} (maintained by Priyanshu Kumar Thakur)`);
  return lines.join('\n');
}

function staleBody(user, kind, repo) {
  return [
    MARKERS.stale(staleBucket(new Date())),
    `Namaste @${user}, a gentle note that this ${kind} has had no activity for over ${STALE_DAYS} days.`,
    '',
    'Still relevant? A short update helps a maintainer pick it up. If it is no longer needed, closing it keeps the queue clean — no pressure either way.',
    '',
    `— Gravion Bot, an automated helper for ${repo} (maintained by Priyanshu Kumar Thakur)`,
  ].join('\n');
}

function mergedBody(user, repo, nextIssues = []) {
  const lines = [
    MARKERS.merged,
    `Merged 🎉 Thank you @${user} for the contribution — you are now part of ${repo}'s history.`,
  ];
  if (nextIssues.length) {
    lines.push('', 'Want a next one? These open issues look like a good fit:');
    for (const it of nextIssues) lines.push(`- #${it.number} ${it.title}`);
  }
  lines.push('', '— Gravion Bot, an automated helper maintained by Priyanshu Kumar Thakur');
  return lines.join('\n');
}

function ciBody(sha, conclusion, url) {
  return [
    MARKERS.ci(sha),
    `Checks for \`${sha.slice(0, 7)}\` finished with conclusion: **${conclusion}**.`,
    url ? `Details: ${url}` : '',
    '',
    '— Gravion Bot',
  ].filter(Boolean).join('\n');
}

async function alreadyCommented(github, owner, repo, number, marker) {
  const comments = await github.paginate(github.rest.issues.listComments, {
    owner, repo, issue_number: number, per_page: 100,
  });
  return comments.some((c) => (c.body || '').includes(marker));
}

async function commentOnce(github, owner, repo, number, marker, body) {
  if (await alreadyCommented(github, owner, repo, number, marker)) return false;
  await github.rest.issues.createComment({ owner, repo, issue_number: number, body });
  return true;
}

async function isFirstContribution(github, owner, repo, user) {
  try {
    const res = await github.rest.search.issuesAndPullRequests({
      q: `repo:${owner}/${repo} author:${user} type:pr`,
      per_page: 2,
    });
    return res.data.total_count <= 1;
  } catch {
    return false;
  }
}

async function applyExistingLabels(github, owner, repo, number, wanted) {
  if (!wanted.length) return [];
  const existing = await github.paginate(github.rest.issues.listLabelsForRepo, {
    owner, repo, per_page: 100,
  });
  const names = new Set(existing.map((l) => l.name.toLowerCase()));
  const apply = wanted.filter((l) => names.has(l.toLowerCase()));
  if (apply.length) {
    await github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: apply });
  }
  return apply;
}

async function findSimilarIssues(github, owner, repo, issue) {
  const words = titleKeywords(issue.title);
  if (words.length < 2) return [];
  try {
    const res = await github.rest.search.issuesAndPullRequests({
      q: `repo:${owner}/${repo} type:issue ${words.join(' ')}`, per_page: 5,
    });
    return (res.data.items || []).filter((it) => it.number !== issue.number)
      .slice(0, 3).map((it) => ({ number: it.number, title: it.title }));
  } catch { return []; }
}

async function findNextIssues(github, owner, repo) {
  try {
    const res = await github.rest.issues.listForRepo({
      owner, repo, state: 'open', labels: 'good first issue', per_page: 3,
    });
    return (res.data || []).filter((it) => !it.pull_request)
      .map((it) => ({ number: it.number, title: it.title }));
  } catch { return []; }
}

async function applySizeLabel(github, owner, repo, pr) {
  try {
    let additions = pr.additions; let deletions = pr.deletions;
    if (additions === undefined) {
      const res = await github.rest.pulls.get({ owner, repo, pull_number: pr.number });
      additions = res.data.additions; deletions = res.data.deletions;
    }
    const size = sizeLabel(additions, deletions);
    const existing = await github.paginate(github.rest.issues.listLabelsForRepo, { owner, repo, per_page: 100 });
    if (!existing.some((l) => l.name === size.name)) {
      await github.rest.issues.createLabel({ owner, repo, name: size.name, color: size.color, description: size.description });
    }
    const stale = (pr.labels || []).map((l) => l.name).filter((n) => n.startsWith('size/') && n !== size.name);
    for (const name of stale) {
      try { await github.rest.issues.removeLabel({ owner, repo, issue_number: pr.number, name }); } catch { /* already gone */ }
    }
    await github.rest.issues.addLabels({ owner, repo, issue_number: pr.number, labels: [size.name] });
    return { ...size, total: (additions || 0) + (deletions || 0) };
  } catch { return null; }
}

async function run({ github, context, core }, options = {}) {
  const allowOwner = options.allowOwner === true;
  const { owner, repo } = context.repo;
  const repoName = `${owner}/${repo}`;
  const event = context.eventName;
  const payload = context.payload;

  if (event === 'issues' && payload.action === 'opened') {
    const issue = payload.issue;
    if (shouldSkip(issue.user.login, allowOwner)) return 'skipped-issue';
    const labels = labelSuggestions(issue.title, issue.body);
    const applied = await applyExistingLabels(github, owner, repo, issue.number, labels);
    const similar = await findSimilarIssues(github, owner, repo, issue);
    const posted = await commentOnce(
      github, owner, repo, issue.number, MARKERS.welcomeIssue,
      welcomeIssueBody(issue.user.login, applied, repoName,
        { similar, security: isSecurityIssue(issue.title, issue.body) }),
    );
    core.info(`issue welcome posted=${posted} labels=${applied.join(',')}`);
    return 'issue';
  }

  if ((event === 'pull_request' || event === 'pull_request_target') && (payload.action === 'opened' || payload.action === 'reopened')) {
    const pr = payload.pull_request;
    if (shouldSkip(pr.user.login, allowOwner)) return 'skipped-pr';
    const first = await isFirstContribution(github, owner, repo, pr.user.login);
    const size = await applySizeLabel(github, owner, repo, pr);
    const posted = await commentOnce(
      github, owner, repo, pr.number, MARKERS.welcomePr,
      welcomePrBody(pr.user.login, first, repoName, size),
    );
    core.info(`pr welcome posted=${posted} first=${first} size=${size ? size.name : 'none'}`);
    return 'pr-opened';
  }

  if ((event === 'pull_request' || event === 'pull_request_target') && payload.action === 'closed') {
    const pr = payload.pull_request;
    if (!pr.merged) return 'pr-closed-unmerged';
    if (shouldSkip(pr.user.login, allowOwner)) return 'skipped-merged';
    const next = await findNextIssues(github, owner, repo);
    const posted = await commentOnce(
      github, owner, repo, pr.number, MARKERS.merged,
      mergedBody(pr.user.login, repoName, next),
    );
    core.info(`merged thanks posted=${posted}`);
    return 'pr-merged';
  }

  if (event === 'schedule' || event === 'workflow_dispatch') {
    // Sweep recent pull requests. GitHub blocks pull_request_target by
    // default in public repositories (Dec 2026), and fork pull_request
    // tokens are read-only, so a scheduled sweep on the default branch is
    // the reliable way to greet contributors and thank merged work.
    const prs = await github.paginate(github.rest.pulls.list, {
      owner, repo, state: 'all', sort: 'updated', direction: 'desc', per_page: 20,
    });
    let greeted = 0;
    for (const pr of prs.slice(0, 20)) {
      if (shouldSkip(pr.user.login, allowOwner)) continue;
      if (pr.state === 'open') {
        const first = await isFirstContribution(github, owner, repo, pr.user.login);
        const size = await applySizeLabel(github, owner, repo, pr);
        if (await commentOnce(github, owner, repo, pr.number, MARKERS.welcomePr,
          welcomePrBody(pr.user.login, first, repoName, size))) greeted += 1;
      } else if (pr.merged_at) {
        const next = await findNextIssues(github, owner, repo);
        if (await commentOnce(github, owner, repo, pr.number, MARKERS.merged,
          mergedBody(pr.user.login, repoName, next))) greeted += 1;
      }
    }
    // Gentle stale reminders: at most 3 per sweep, one per item per month,
    // only after 21 quiet days. Owner and bot items are never nudged.
    let nudged = 0;
    try {
      const now = new Date();
      const open = await github.paginate(github.rest.issues.listForRepo, {
        owner, repo, state: 'open', sort: 'updated', direction: 'asc', per_page: 20,
      });
      for (const item of open.slice(0, 20)) {
        if (nudged >= 3) break;
        if (shouldSkip(item.user.login, allowOwner)) continue;
        if (!isStale(item.updated_at, now)) continue;
        const kind = item.pull_request ? 'pull request' : 'issue';
        if (await commentOnce(github, owner, repo, item.number,
          MARKERS.stale(staleBucket(now)), staleBody(item.user.login, kind, repoName))) nudged += 1;
      }
    } catch { /* stale pass is best-effort */ }
    core.info(`sweep greeted=${greeted} stale-nudged=${nudged}`);
    return 'sweep';
  }

  if (event === 'workflow_run' && payload.action === 'completed') {
    const wr = payload.workflow_run;
    const prs = wr.pull_requests || [];
    if (!prs.length || !wr.head_sha) return 'ci-no-pr';
    // Never comment on our own bot workflow runs.
    if (/gravion bot/i.test(wr.name || '')) return 'ci-self';
    for (const pr of prs) {
      await commentOnce(
        github, owner, repo, pr.number, MARKERS.ci(wr.head_sha),
        ciBody(wr.head_sha, wr.conclusion || 'unknown', wr.html_url),
      );
    }
    return 'ci';
  }

  core.info(`nothing to do for ${event}/${payload.action || ''}`);
  return 'noop';
}

module.exports = {
  OWNER, MARKERS, STALE_DAYS, SIZE_LABELS, isBotActor, shouldSkip,
  labelSuggestions, sizeLabel, isSecurityIssue, titleKeywords,
  staleBucket, isStale, welcomePrBody, welcomeIssueBody, staleBody,
  mergedBody, ciBody, run,
};
