'use strict';

// Gravion Bot — serverless GitHub automation. Contributor code is never executed.
const { loadConfig } = require('./config');
const { triageIssue } = require('./triage');
const { reviewPullRequest } = require('./review');
const { diagnoseWorkflowRun } = require('./ci');
const { handleCommand } = require('./commands');
const { safeCommentText } = require('./security');
const { dependencySummary, mergeConflictNotice, discussionWelcome, DISCUSSION_MARKER, staleDecision, duplicateCandidates, pathLabels, suggestReviewers, stalePrNudge } = require('./automation');
const { createLogger } = require('./observability');
const { retrySafe } = require('./github-api');
const { buildDigest, DIGEST_MARKER } = require('./digest');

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
  const total = (Number(additions) || 0) + (Number(deletions) || 0);
  return SIZE_LABELS.find((label) => total <= label.max);
}

function isSecurityIssue(title, body) {
  return /\b(security|vulnerab|exploit|cve|privilege escalation|auth bypass)\b/i.test(`${title || ''}\n${body || ''}`);
}

function titleKeywords(title) {
  const stop = new Set(['the', 'and', 'for', 'with', 'when', 'this', 'that', 'from', 'into', 'does', 'not', 'bug', 'issue', 'error', 'fix', 'add', 'support']);
  return [...new Set((title || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((word) => word.length > 3 && !stop.has(word)))].slice(0, 5);
}

function staleBucket(date) {
  return date.toISOString().slice(0, 7);
}

function isStale(updatedAt, now, days = STALE_DAYS) {
  const updated = new Date(updatedAt).getTime();
  return Number.isFinite(updated) && now.getTime() - updated >= days * 24 * 60 * 60 * 1000;
}

function isBotActor(actor) {
  return !actor || actor.endsWith('[bot]') || actor === 'github-actions';
}

function shouldSkip(actor, allowOwner, repositoryOwner = OWNER) {
  if (isBotActor(actor)) return true;
  if (actor === repositoryOwner && !allowOwner) return true;
  return false;
}

function labelSuggestions(title, body) {
  const text = `${title || ''}\n${body || ''}`.toLowerCase();
  const labels = [];
  if (/\b(bug|error|crash|fail|broken|exception)\b/.test(text)) labels.push('bug');
  if (/\b(feature|request|enhancement|add support)\b/.test(text)) labels.push('enhancement');
  if (/\b(doc|docs|readme|documentation|typo)\b/.test(text)) labels.push('documentation');
  if (/\b(question|how to|help|usage)\b/.test(text)) labels.push('question');
  if (/\b(security|vulnerab|exploit|cve)\b/.test(text)) labels.push('security');
  return labels;
}

function welcomePrBody(user, firstTime, repo, size, extras = {}) {
  const lines = [
    MARKERS.welcomePr,
    `Namaste @${user}, and thank you for opening this pull request${firstTime ? ' — welcome to Gravion, this looks like your first contribution here 🎉' : ''}.`,
    '',
    'A maintainer will review it soon. A quick checklist that speeds review up:',
    '- [ ] The change is described clearly (what and why)',
    '- [ ] Checks pass, or a failure is explained',
    '- [ ] Tests cover the change where the project has tests',
  ];
  if (size) lines.push('', `Size: **${size.name}** (${size.total} changed lines).${size.name === 'size/XL' ? ' Large pull requests are easier to review when split into smaller pieces, if practical.' : ''}`);
  if (extras.reviewers?.length) lines.push('', `Suggested reviewers from CODEOWNERS: ${extras.reviewers.map((r) => `@${r}`).join(', ')}.`);
  if (extras.pathLabels?.length) lines.push('', `Areas touched: ${extras.pathLabels.map((l) => `\`${l}\``).join(', ')}.`);
  if (firstTime) lines.push('', 'New here? Small, focused pull requests get merged fastest. Questions are welcome on this thread.');
  lines.push('', `— Gravion Bot, an automated helper for ${repo}`);
  return lines.join('\n');
}

function welcomeIssueBody(user, labels, repo, extras = {}) {
  const lines = [
    MARKERS.welcomeIssue,
    `Namaste @${user}, and thank you for opening this issue.`,
    '',
    labels.length ? `Suggested label${labels.length > 1 ? 's' : ''}: ${labels.map((label) => `\`${label}\``).join(', ')}.`
      : 'A maintainer will triage it soon. Steps to reproduce and version details help a lot.',
  ];
  if (extras.summary) lines.push('', `**Triage summary:** ${extras.summary}`);
  if (extras.priority === 'high') lines.push('', '**Triage priority:** high — maintainer attention is recommended.');
  if (extras.missing?.length) lines.push('', '**Helpful details to add:**', ...extras.missing.map((item) => `- ${item}`));
  if (extras.similar?.length) {
    lines.push('', 'Possibly related earlier issues (please check before opening a duplicate):');
    for (const item of extras.similar) lines.push(`- #${item.number} ${safeCommentText(item.title, 180)}`);
  }
  if (extras.security) {
    lines.push('', '🔒 This looks security-related. Please do not post exploit details, credentials, or other users\' data in a public issue.',
      `Report it privately instead: https://github.com/${repo}/security/advisories/new — thank you for disclosing responsibly.`);
  } else {
    lines.push('', 'For security reports, please use private disclosure instead of a public issue where the repository provides it.');
  }
  lines.push('', `— Gravion Bot, an automated helper for ${repo}`);
  return lines.join('\n');
}

function staleBody(user, kind, repo, now = new Date(), days = STALE_DAYS) {
  return [
    MARKERS.stale(staleBucket(now)),
    `Namaste @${user}, a gentle note that this ${kind} has had no activity for over ${days} days.`,
    '',
    'Still relevant? A short update helps a maintainer pick it up. If it is no longer needed, closing it keeps the queue clean — no pressure either way.',
    '',
    `— Gravion Bot, an automated helper for ${repo}`,
  ].join('\n');
}

function mergedBody(user, repo, nextIssues = []) {
  const lines = [MARKERS.merged, `Merged 🎉 Thank you @${user} for the contribution — you are now part of ${repo}'s history.`];
  if (nextIssues.length) {
    lines.push('', 'Want a next one? These open issues look like a good fit:');
    for (const item of nextIssues) lines.push(`- #${item.number} ${safeCommentText(item.title, 180)}`);
  }
  lines.push('', `— Gravion Bot, an automated helper for ${repo}`);
  return lines.join('\n');
}

function ciBody(sha, conclusion, url) {
  return [MARKERS.ci(sha), `Checks for \`${sha.slice(0, 7)}\` finished with conclusion: **${conclusion}**.`, url ? `Details: ${url}` : '', '', '— Gravion Bot'].filter(Boolean).join('\n');
}

async function alreadyCommented(github, owner, repo, number, marker) {
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: number, per_page: 100 });
  return comments.some((comment) => (comment.body || '').includes(marker));
}

async function commentOnce(github, owner, repo, number, marker, body, options = {}) {
  if (options.dryRun) return true; // dry-run: report intended comment, post nothing
  return retrySafe(async () => {
    if (await alreadyCommented(github, owner, repo, number, marker)) return false;
    await github.rest.issues.createComment({ owner, repo, issue_number: number, body });
    return true;
  }, { attempts: 3 });
}

async function isFirstContribution(github, owner, repo, user) {
  try {
    const response = await github.rest.search.issuesAndPullRequests({ q: `repo:${owner}/${repo} author:${user} type:pr`, per_page: 2 });
    return response.data.total_count <= 1;
  } catch { return false; }
}

async function getLabels(github, owner, repo) {
  return github.paginate(github.rest.issues.listLabelsForRepo, { owner, repo, per_page: 100 });
}

async function applyExistingLabels(github, owner, repo, number, wanted, knownLabels) {
  if (!wanted.length) return [];
  const existing = knownLabels || await getLabels(github, owner, repo);
  const names = new Map(existing.map((label) => [label.name.toLowerCase(), label.name]));
  const apply = [...new Set(wanted.map((label) => String(label).toLowerCase()))]
    .filter((label) => names.has(label)).map((label) => names.get(label));
  if (apply.length) await github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: apply });
  return apply;
}

async function findSimilarIssues(github, owner, repo, issue) {
  const words = titleKeywords(issue.title);
  if (words.length < 2) return [];
  try {
    const response = await github.rest.search.issuesAndPullRequests({ q: `repo:${owner}/${repo} type:issue ${words.join(' ')}`, per_page: 5 });
    const items = (response.data.items || []).filter((item) => item.number !== issue.number);
    const ranked = duplicateCandidates(issue, items, 0.2);
    const byNumber = new Map(items.map((item) => [item.number, item]));
    return (ranked.length ? ranked.map((r) => byNumber.get(r.number)) : items)
      .slice(0, 3).map((item) => ({ number: item.number, title: item.title }));
  } catch { return []; }
}

async function findNextIssues(github, owner, repo) {
  try {
    const response = await github.rest.issues.listForRepo({ owner, repo, state: 'open', labels: 'good first issue', per_page: 3 });
    return (response.data || []).filter((item) => !item.pull_request).map((item) => ({ number: item.number, title: item.title }));
  } catch { return []; }
}

async function applySizeLabel(github, owner, repo, pr) {
  try {
    let additions = pr.additions;
    let deletions = pr.deletions;
    if (additions === undefined || deletions === undefined) {
      const response = await github.rest.pulls.get({ owner, repo, pull_number: pr.number });
      additions = response.data.additions;
      deletions = response.data.deletions;
    }
    const size = sizeLabel(additions, deletions);
    const existing = await getLabels(github, owner, repo);
    if (!existing.some((label) => label.name === size.name)) {
      try { await github.rest.issues.createLabel({ owner, repo, name: size.name, color: size.color, description: size.description }); }
      catch (error) { if (error.status !== 422) throw error; }
    }
    const stale = (pr.labels || []).map((label) => label.name).filter((name) => name.startsWith('size/') && name !== size.name);
    for (const name of stale) {
      try { await github.rest.issues.removeLabel({ owner, repo, issue_number: pr.number, name }); }
      catch (error) { if (error.status !== 404) throw error; }
    }
    await github.rest.issues.addLabels({ owner, repo, issue_number: pr.number, labels: [size.name] });
    return { ...size, total: (Number(additions) || 0) + (Number(deletions) || 0) };
  } catch (error) {
    return null;
  }
}

async function prAutomationExtras(github, owner, repo, pr, config) {
  const extras = { reviewers: [], pathLabels: [] };
  if (!config.features.pathLabels && !config.features.reviewerSuggestions) return extras;
  try {
    const files = await github.paginate(github.rest.pulls.listFiles,
      { owner, repo, pull_number: pr.number, per_page: 100 });
    const changed = (files || []).slice(0, 300);
    if (config.features.pathLabels) {
      extras.pathLabels = pathLabels(changed);
      if (extras.pathLabels.length && !config.dryRun) {
        await applyExistingLabels(github, owner, repo, pr.number, extras.pathLabels);
      }
    }
    if (config.features.reviewerSuggestions) {
      let codeowners = '';
      for (const path of ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']) {
        try {
          const res = await github.rest.repos.getContent({ owner, repo, path });
          if (res.data?.content) { codeowners = Buffer.from(res.data.content, 'base64').toString('utf8'); break; }
        } catch { /* try next location */ }
      }
      extras.reviewers = suggestReviewers(changed, codeowners, pr.user?.login);
      const already = new Set((pr.requested_reviewers || []).map((r) => (r.login || '').toLowerCase()));
      const fresh = extras.reviewers.filter((r) => !r.includes('/') && !already.has(r.toLowerCase()));
      if (fresh.length && !config.dryRun && github.rest.pulls.requestReviewers) {
        try { await github.rest.pulls.requestReviewers({ owner, repo, pull_number: pr.number, reviewers: fresh }); }
        catch { /* suggestion still shows in the welcome comment */ }
      }
    }
  } catch { /* automation extras are best-effort, never block review */ }
  return extras;
}

async function sweep({ github, context, core }, config, allowOwner) {
  const { owner, repo } = context.repo;
  const repoName = `${owner}/${repo}`;
  const maxItems = config.limits.maxSweepItems;
  let greeted = 0;
  // Feature toggles gate the sweep too: disabled features must not greet,
  // thank, label, or spend GitHub API calls on that work.
  if (config.features.welcomes || config.features.labels) {
    const prs = await github.paginate(github.rest.pulls.list, { owner, repo, state: 'all', sort: 'updated', direction: 'desc', per_page: maxItems });
    for (const pr of prs.slice(0, maxItems)) {
      if (greeted >= (config.limits.maxCommentsPerRun || 10)) break;
      if (shouldSkip(pr.user?.login, allowOwner, owner)) continue;
      if (pr.state === 'open') {
        const size = (config.features.labels && !config.dryRun) ? await applySizeLabel(github, owner, repo, pr) : null;
        if (config.features.welcomes) {
          const first = await isFirstContribution(github, owner, repo, pr.user.login);
          if (await commentOnce(github, owner, repo, pr.number, MARKERS.welcomePr, welcomePrBody(pr.user.login, first, repoName, size), { dryRun: config.dryRun })) greeted += 1;
        }
      } else if (pr.merged_at && config.features.welcomes) {
        const next = await findNextIssues(github, owner, repo);
        if (await commentOnce(github, owner, repo, pr.number, MARKERS.merged, mergedBody(pr.user.login, repoName, next), { dryRun: config.dryRun })) greeted += 1;
      }
    }
  }

  let nudged = 0;
  if (config.features.staleReminders) {
    const now = new Date();
    try {
      const open = await github.paginate(github.rest.issues.listForRepo, {
        owner, repo, state: 'open', sort: 'updated', direction: 'asc', per_page: maxItems,
      });
      for (const item of open.slice(0, maxItems)) {
        if (nudged >= config.limits.maxStaleRemindersPerSweep) break;
        if (shouldSkip(item.user?.login, allowOwner, owner) || staleDecision(item, now, config.limits.staleDays) === 'exempt' || !isStale(item.updated_at, now, config.limits.staleDays)) continue;
        const kind = item.pull_request ? 'pull request' : 'issue';
        const nudge = stalePrNudge(item, now, config.limits.staleDays);
        if (item.pull_request && !nudge) continue; // draft PRs never nudge
        const body = nudge?.audience === 'reviewers'
          ? [MARKERS.stale(staleBucket(now)),
             `Namaste ${nudge.reviewers.map((r) => `@${r}`).join(', ')}, this pull request has been waiting for review with no activity for over ${config.limits.staleDays} days.`,
             '', 'A short look or a note on what is blocking would help the author a lot — thank you.',
             '', `— Gravion Bot, an automated helper for ${repoName}`].join('\n')
          : staleBody(item.user.login, kind, repoName, now, config.limits.staleDays);
        if (await commentOnce(github, owner, repo, item.number, MARKERS.stale(staleBucket(now)), body, { dryRun: config.dryRun })) nudged += 1;
      }
    } catch (error) {
      core.warning?.(`Stale reminder sweep was skipped: ${String(error.message || error).slice(0, 160)}`);
    }
  }
  let digest = null;
  if (config.features.weeklyDigest) {
    try {
      const open = await github.paginate(github.rest.issues.listForRepo,
        { owner, repo, state: 'open', per_page: 100 });
      const items = (open || []).slice(0, 100);
      const built = buildDigest({ issues: items.filter((i) => !i.pull_request),
        prs: items.filter((i) => i.pull_request), staleDays: config.limits.staleDays });
      const marker = DIGEST_MARKER(built.week);
      const existing = items.find((i) => String(i.body || '').includes(marker));
      if (existing) digest = 'already-posted';
      else if (config.dryRun) digest = 'dry-run';
      else {
        await github.rest.issues.create({ owner, repo, title: built.title, body: built.body });
        digest = 'posted';
      }
    } catch (error) {
      core.warning?.(`Weekly digest skipped: ${String(error.message || error).slice(0, 160)}`);
      digest = 'failed-safely';
    }
  }
  core.info(JSON.stringify({ event: 'sweep_complete', greeted, staleReminders: nudged, digest }));
  return 'sweep';
}

async function run({ github, context, core = { info() {}, warning() {} } }, options = {}) {
  const allowOwner = options.allowOwner === true;
  const env = options.env || process.env;
  const { owner, repo } = context.repo;
  const repoName = `${owner}/${repo}`;
  const event = context.eventName;
  const payload = context.payload;
  const config = options.config || await loadConfig(github, owner, repo, core);
  const log = createLogger({ sink: (line) => core.info(line), base: { repo: repoName, event } });
  log.info('run_start', { action: payload.action || null });

  if (event === 'issues' && payload.action === 'opened') {
    const issue = payload.issue;
    if (shouldSkip(issue.user?.login, allowOwner, owner)) return 'skipped-issue';
    let labels = [];
    let triage = { summary: '', missing: [], priority: 'normal', securityConcern: false };
    if (config.features.labels || config.features.aiIssueTriage) {
      try {
        const availableLabels = await getLabels(github, owner, repo);
        if (config.features.aiIssueTriage) {
          triage = await triageIssue({ issue, availableLabels, env, core });
          labels = triage.labels;
        } else {
          labels = labelSuggestions(issue.title, issue.body).filter((label) => availableLabels.some((item) => item.name.toLowerCase() === label));
        }
        if (config.features.labels && !config.dryRun) await applyExistingLabels(github, owner, repo, issue.number, labels, availableLabels);
      } catch (error) {
        core.warning?.(`Issue label triage skipped: ${String(error.message || error).slice(0, 150)}`);
      }
    }
    const similar = await findSimilarIssues(github, owner, repo, issue);
    const security = isSecurityIssue(issue.title, issue.body) || triage.securityConcern === true;
    const body = welcomeIssueBody(issue.user.login, labels, repoName, { ...triage, similar, security });
    const posted = config.features.welcomes
      ? await commentOnce(github, owner, repo, issue.number, MARKERS.welcomeIssue, body, { dryRun: config.dryRun })
      : false;
    core.info(JSON.stringify({ event: 'issue_triaged', issue: issue.number, posted, labels: labels.length, source: triage.source || 'keywords' }));
    return 'issue';
  }

  if (['pull_request', 'pull_request_target'].includes(event) && ['opened', 'reopened', 'synchronize'].includes(payload.action)) {
    const pr = payload.pull_request;
    // Dependency PRs come from a bot actor; summarise them instead of skipping silently.
    if (config.features.dependencySummaries && ['opened', 'reopened'].includes(payload.action)) {
      const dep = dependencySummary(pr);
      if (dep) {
        const posted = await commentOnce(github, owner, repo, pr.number, '<!-- gravion-bot:dependency -->',
          `<!-- gravion-bot:dependency -->\n${dep.body}\n\n— Gravion Bot`, { dryRun: config.dryRun });
        log.info('dependency_summary', { pr: pr.number, posted, majorBump: dep.majorBump });
        return 'dependency-pr';
      }
    }
    if (shouldSkip(pr.user?.login, allowOwner, owner)) return 'skipped-pr';
    if (config.features.mergeConflictNotices) {
      const conflict = mergeConflictNotice(pr);
      if (conflict) await commentOnce(github, owner, repo, pr.number, `<!-- gravion-bot:conflict:${pr.head?.sha || ''} -->`,
        `<!-- gravion-bot:conflict:${pr.head?.sha || ''} -->\n${conflict}\n\n— Gravion Bot`, { dryRun: config.dryRun });
    }
    const size = (config.features.labels && !config.dryRun) ? await applySizeLabel(github, owner, repo, pr) : null;
    const extras = ['opened', 'reopened'].includes(payload.action)
      ? await prAutomationExtras(github, owner, repo, pr, config) : { reviewers: [], pathLabels: [] };
    if (config.features.welcomes && ['opened', 'reopened'].includes(payload.action)) {
      const first = await isFirstContribution(github, owner, repo, pr.user.login);
      const posted = await commentOnce(github, owner, repo, pr.number, MARKERS.welcomePr, welcomePrBody(pr.user.login, first, repoName, size, extras), { dryRun: config.dryRun });
      core.info(JSON.stringify({ event: 'pr_welcome', pr: pr.number, posted, first, size: size?.name || null }));
    }
    if (config.features.aiPullRequestReview || config.features.securityScan !== false) {
      const result = await reviewPullRequest({ github, context, env, config, core });
      core.info(JSON.stringify({ event: 'pr_ai_review', pr: pr.number, ...result }));
    }
    return payload.action === 'synchronize' ? 'pr-updated' : 'pr-opened';
  }

  if (['pull_request', 'pull_request_target'].includes(event) && payload.action === 'closed') {
    const pr = payload.pull_request;
    if (!pr.merged) return 'pr-closed-unmerged';
    if (shouldSkip(pr.user?.login, allowOwner, owner)) return 'skipped-merged';
    if (!config.features.welcomes) return 'pr-merged-welcomes-disabled';
    const next = await findNextIssues(github, owner, repo);
    const posted = await commentOnce(github, owner, repo, pr.number, MARKERS.merged, mergedBody(pr.user.login, repoName, next), { dryRun: config.dryRun });
    core.info(JSON.stringify({ event: 'pr_merged', pr: pr.number, posted }));
    return 'pr-merged';
  }

  if (event === 'issue_comment' && payload.action === 'created') {
    if (!config.features.commands) return 'commands-disabled';
    return handleCommand({ github, context, core }, config, {
      isStale: (updatedAt) => isStale(updatedAt, new Date(), config.limits.staleDays),
      sweep: () => sweep({ github, context, core }, config, allowOwner),
      postComment: (number, marker, body) => commentOnce(github, owner, repo, number, marker, body, { dryRun: config.dryRun }),
    });
  }

  if (event === 'schedule' || event === 'workflow_dispatch') return sweep({ github, context, core }, config, allowOwner);

  if (event === 'workflow_run' && payload.action === 'completed') {
    if (/gravion bot/i.test(payload.workflow_run?.name || '')) return 'ci-self';
    const result = await diagnoseWorkflowRun({ github, context, env, config, core });
    return result.status === 'published' ? 'ci' : `ci-${result.status}`;
  }

  if (event === 'discussion' && payload.action === 'created' && config.features.discussions) {
    const d = payload.discussion;
    if (shouldSkip(d?.user?.login, allowOwner, owner)) return 'skipped-discussion';
    // Discussions use GraphQL; without it, log honestly instead of faking a post.
    if (!github.graphql || !d?.node_id) { log.warn('discussion_no_graphql', {}); return 'discussion-unsupported'; }
    try {
      // Idempotency: a redelivered discussion event must not welcome twice.
      const existing = await github.graphql(
        'query($id:ID!){node(id:$id){... on Discussion{comments(first:50){nodes{body}}}}}',
        { id: d.node_id });
      const bodies = existing?.node?.comments?.nodes || [];
      if (bodies.some((c) => String(c.body || '').includes(DISCUSSION_MARKER))) return 'discussion-already-welcomed';
      await github.graphql('mutation($id:ID!,$body:String!){addDiscussionComment(input:{discussionId:$id,body:$body}){comment{id}}}',
        { id: d.node_id, body: discussionWelcome(d.user.login) });
    } catch (error) {
      log.warn('discussion_failed', { error: String(error.message || error).slice(0, 160) });
      return 'discussion-failed-safely';
    }
    return 'discussion';
  }
  log.info('noop', { action: payload.action || null });
  return 'noop';
}

module.exports = {
  OWNER, MARKERS, STALE_DAYS, SIZE_LABELS, isBotActor, shouldSkip, labelSuggestions,
  sizeLabel, isSecurityIssue, titleKeywords, staleBucket, isStale,
  welcomePrBody, welcomeIssueBody, staleBody, mergedBody, ciBody,
  alreadyCommented, commentOnce, applyExistingLabels, findSimilarIssues, findNextIssues,
  applySizeLabel, prAutomationExtras, sweep, run,
};
