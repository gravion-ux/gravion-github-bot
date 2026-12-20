'use strict';
const { safeCommentText } = require('./security');
function dependencySummary(pr = {}) {
  const m = String(pr.title || '').match(/bump\s+(\S+)\s+from\s+(\S+)\s+to\s+(\S+)/i);
  if (!m) return null;
  const major = (v) => Number(String(v).replace(/^v/, '').split('.')[0]) || 0;
  return { package: m[1], from: m[2], to: m[3], majorBump: major(m[3]) > major(m[2]),
    body: `Dependency update: \`${safeCommentText(m[1], 80)}\` ${safeCommentText(m[2], 40)} → ${safeCommentText(m[3], 40)}${major(m[3]) > major(m[2]) ? ' (major version — check breaking changes)' : ''}.` };
}
function mergeConflictNotice(pr = {}) {
  if (pr.mergeable !== false && pr.mergeable_state !== 'dirty') return null;
  return `This pull request has merge conflicts with the base branch. Please rebase or merge the base branch and resolve the conflicts; no automatic merge was attempted.`;
}
function repoHealth({ openIssues = 0, openPrs = 0, staleItems = 0, ciGreen = null, hasSecurityPolicy = false, hasContributing = false } = {}) {
  let score = 100;
  score -= Math.min(25, staleItems * 2); score -= Math.min(15, Math.max(0, openPrs - 10));
  score -= Math.min(15, Math.max(0, openIssues - 30) / 2);
  if (ciGreen === false) score -= 25;
  if (!hasSecurityPolicy) score -= 10;
  if (!hasContributing) score -= 5;
  score = Math.max(0, Math.round(score));
  return { score, grade: score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'E' };
}
function tokenSet(text) { return new Set(String(text || '').toLowerCase().replace(/\W+/g, ' ').split(' ').filter((w) => w.length > 2)); }
function duplicateCandidates(issue, existing = [], threshold = 0.55) {
  const a = tokenSet(`${issue.title} ${issue.body || ''}`);
  return existing.map((e) => { const b = tokenSet(`${e.title} ${e.body || ''}`);
    const inter = [...a].filter((w) => b.has(w)).length;
    const sim = inter / Math.max(1, new Set([...a, ...b]).size);
    return { number: e.number, similarity: Number(sim.toFixed(3)) }; })
    .filter((r) => r.similarity >= threshold).sort((x, y) => y.similarity - x.similarity);
}
const DISCUSSION_MARKER = '<!-- gravion-bot:discussion-welcome -->';
function discussionWelcome(user) { return `${DISCUSSION_MARKER}\nWelcome @${safeCommentText(user, 40)} — thanks for starting a discussion. Please include reproduction details and what you already tried so maintainers can help faster.`; }
function staleDecision(item, now = new Date(), staleDays = 21) {
  const ageDays = (now - new Date(item.updated_at)) / 86400000;
  if (item.labels?.some((l) => /pinned|security|blocked/i.test(l.name || l))) return 'exempt';
  if (ageDays >= staleDays * 2) return 'close_candidate_needs_maintainer';
  if (ageDays >= staleDays) return 'remind';
  return 'active';
}
function classifyCiFailure(log = '') {
  const t = String(log).toLowerCase();
  if (/npm err|yarn error|pnpm.*err|dependency|lockfile|eresolve/.test(t)) return 'dependency';
  if (/syntaxerror|unexpected token|compile|tsc|type error/.test(t)) return 'compile';
  if (/test.*fail|assertion|expected .* received/.test(t)) return 'test';
  if (/timeout|timed out|cancelled/.test(t)) return 'timeout';
  if (/permission denied|eacces|403|401/.test(t)) return 'permission';
  if (/network|enotfound|econnreset|502|503/.test(t)) return 'network';
  if (/lint|eslint|prettier|format/.test(t)) return 'lint';
  return 'unknown';
}
function reviewCoverage(prs = []) {
  const total = prs.length;
  const reviewed = prs.filter((p) => p.reviewed || p.reviews > 0).length;
  return { total, reviewed, percent: total ? Math.round((reviewed / total) * 100) : 100 };
}
// Path-based PR labels: deterministic from changed file paths. Only labels
// that already exist in the repo are ever applied (bot-side gate), so this
// never creates label clutter on its own.
function pathLabels(files = []) {
  const labels = new Set();
  for (const file of files || []) {
    const path = String(file.filename || file.path || file || '').toLowerCase();
    if (!path) continue;
    if (/\.(md|mdx|rst|txt)$/.test(path) || /(^|\/)docs?\//.test(path)) labels.add('documentation');
    if (/(^|\/)(tests?|__tests__|spec)\//.test(path) || /\.(test|spec)\.[a-z]+$/.test(path)) labels.add('tests');
    if (path.startsWith('.github/workflows/') || /(^|\/)\.gitlab-ci\.yml$/.test(path)) labels.add('ci');
    if (/(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|requirements[^/]*\.txt|pipfile(\.lock)?|go\.(mod|sum)|cargo\.(toml|lock)|gemfile(\.lock)?|composer\.(json|lock))$/.test(path)) labels.add('dependencies');
    if (/(^|\/)(security|auth|crypto|secrets?)(\/|\.|-|_)/.test(path) || path === 'security.md') labels.add('security');
  }
  return [...labels].sort();
}

// CODEOWNERS parsing + reviewer suggestion. GitHub semantics: the last
// matching pattern wins for a file. Owners are @user or @org/team; email
// owners and bots are never suggested, and the PR author is excluded.
function parseCodeowners(text) {
  const rules = [];
  for (const rawLine of String(text || '').split('\n')) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const owners = parts.slice(1).filter((o) => /^@[A-Za-z0-9-]+(\/[A-Za-z0-9-]+)?$/.test(o));
    if (owners.length) rules.push({ pattern: parts[0], owners });
  }
  return rules.slice(0, 500);
}
function codeownersMatch(pattern, path) {
  let pat = String(pattern || '');
  if (!pat) return false;
  const dirOnly = pat.endsWith('/');
  if (dirOnly) pat = pat.slice(0, -1);
  const anchored = pat.startsWith('/') || pat.includes('/');
  pat = pat.replace(/^\//, '');
  const esc = pat.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\u0001/g, '.*')
    .replace(/\?/g, '[^/]');
  const re = new RegExp(anchored ? `^${esc}($|/)` : `(^|/)${esc}($|/)`);
  return re.test(path);
}
function suggestReviewers(files = [], codeownersText = '', author = '', cap = 3) {
  const rules = parseCodeowners(codeownersText);
  if (!rules.length) return [];
  const counts = new Map();
  for (const file of files || []) {
    const path = String(file.filename || file.path || file || '');
    if (!path) continue;
    let owners = [];
    for (const rule of rules) if (codeownersMatch(rule.pattern, path)) owners = rule.owners;
    for (const owner of owners) {
      const login = owner.slice(1);
      if (login.toLowerCase() === String(author || '').toLowerCase()) continue;
      if (/\[bot\]$/i.test(login)) continue;
      counts.set(login, (counts.get(login) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, Math.min(cap, 10))).map(([login]) => login);
}

// Stale PR nudge audience: a PR waiting on requested reviewers nudges the
// reviewers, not the author; drafts and exempt labels never nudge.
function stalePrNudge(item, now = new Date(), staleDays = 21) {
  if (!item?.pull_request || item.draft) return null;
  if (staleDecision(item, now, staleDays) !== 'remind' &&
      staleDecision(item, now, staleDays) !== 'close_candidate_needs_maintainer') return null;
  const reviewers = (item.requested_reviewers || []).map((r) => r.login || r).filter(Boolean);
  return reviewers.length
    ? { audience: 'reviewers', reviewers: reviewers.slice(0, 5) }
    : { audience: 'author', reviewers: [] };
}

module.exports = { dependencySummary, mergeConflictNotice, repoHealth,
  duplicateCandidates, discussionWelcome, DISCUSSION_MARKER, staleDecision, classifyCiFailure, reviewCoverage,
  pathLabels, parseCodeowners, codeownersMatch, suggestReviewers, stalePrNudge };
