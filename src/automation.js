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
module.exports = { dependencySummary, mergeConflictNotice, repoHealth,
  duplicateCandidates, discussionWelcome, DISCUSSION_MARKER, staleDecision, classifyCiFailure, reviewCoverage };
