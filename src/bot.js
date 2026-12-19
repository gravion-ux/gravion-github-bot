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
};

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

function welcomePrBody(user, firstTime, repo) {
  const lines = [
    MARKERS.welcomePr,
    `Namaste @${user}, and thank you for opening this pull request${firstTime ? ' — welcome to Gravion, this looks like your first contribution here' : ''}.`,
    '',
    'A maintainer will review it soon. Please make sure the checks pass and the change is described clearly.',
    '',
    `— Gravion Bot, an automated helper for ${repo} (maintained by Priyanshu Kumar Thakur)`,
  ];
  return lines.join('\n');
}

function welcomeIssueBody(user, labels, repo) {
  const lines = [
    MARKERS.welcomeIssue,
    `Namaste @${user}, and thank you for opening this issue.`,
    '',
    labels.length
      ? `Suggested label${labels.length > 1 ? 's' : ''}: ${labels.map((l) => `\`${l}\``).join(', ')}.`
      : 'A maintainer will triage it soon. Steps to reproduce and version details help a lot.',
    '',
    'For security reports, please use private disclosure instead of a public issue where the repository provides it.',
    '',
    `— Gravion Bot, an automated helper for ${repo} (maintained by Priyanshu Kumar Thakur)`,
  ];
  return lines.join('\n');
}

function mergedBody(user, repo) {
  return [
    MARKERS.merged,
    `Merged. Thank you @${user} for the contribution — you are now part of ${repo}'s history.`,
    '',
    '— Gravion Bot, an automated helper maintained by Priyanshu Kumar Thakur',
  ].join('\n');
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
    const posted = await commentOnce(
      github, owner, repo, issue.number, MARKERS.welcomeIssue,
      welcomeIssueBody(issue.user.login, applied, repoName),
    );
    core.info(`issue welcome posted=${posted} labels=${applied.join(',')}`);
    return 'issue';
  }

  if ((event === 'pull_request' || event === 'pull_request_target') && (payload.action === 'opened' || payload.action === 'reopened')) {
    const pr = payload.pull_request;
    if (shouldSkip(pr.user.login, allowOwner)) return 'skipped-pr';
    const first = await isFirstContribution(github, owner, repo, pr.user.login);
    const posted = await commentOnce(
      github, owner, repo, pr.number, MARKERS.welcomePr,
      welcomePrBody(pr.user.login, first, repoName),
    );
    core.info(`pr welcome posted=${posted} first=${first}`);
    return 'pr-opened';
  }

  if ((event === 'pull_request' || event === 'pull_request_target') && payload.action === 'closed') {
    const pr = payload.pull_request;
    if (!pr.merged) return 'pr-closed-unmerged';
    if (shouldSkip(pr.user.login, allowOwner)) return 'skipped-merged';
    const posted = await commentOnce(
      github, owner, repo, pr.number, MARKERS.merged,
      mergedBody(pr.user.login, repoName),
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
        if (await commentOnce(github, owner, repo, pr.number, MARKERS.welcomePr,
          welcomePrBody(pr.user.login, first, repoName))) greeted += 1;
      } else if (pr.merged_at) {
        if (await commentOnce(github, owner, repo, pr.number, MARKERS.merged,
          mergedBody(pr.user.login, repoName))) greeted += 1;
      }
    }
    core.info(`sweep greeted=${greeted}`);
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
  OWNER, MARKERS, isBotActor, shouldSkip, labelSuggestions,
  welcomePrBody, welcomeIssueBody, mergedBody, ciBody, run,
};
