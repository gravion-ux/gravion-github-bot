'use strict';

// Custom review rules: a repository defines its own added-line rules in
// .gravion.json under review.customRules, e.g.
//   { "id": "no-console", "pattern": "console\\.log\\(", "severity": "low",
//     "title": "Debug logging left in", "advice": "Use the logger instead.",
//     "paths": "src/" }
// Rules come from the repository's own config (trusted owner input, same
// trust level as the workflow file), but they are still validated hard:
// bounded count/length, no catastrophic-backtracking shapes, line text is
// length-capped before matching, and invalid rules are dropped with a
// warning instead of breaking the review.

const { addedLineTexts } = require('./scan');
const { isSensitivePath, safeCommentText } = require('./security');

const MAX_RULES = 50;
const MAX_PATTERN = 300;
const SEVERITY_WEIGHT = { low: 5, medium: 15, high: 25, critical: 40 };
// Nested quantifiers like (a+)+ are the classic ReDoS shape; reject them.
const CATASTROPHIC = /(\([^)]*[+*][^)]*\))[+*]/;

function validateCustomRule(rule) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return 'rule must be an object';
  if (typeof rule.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(rule.id)) return 'id must be kebab-case, max 64 chars';
  if (typeof rule.pattern !== 'string' || !rule.pattern || rule.pattern.length > MAX_PATTERN) return `pattern must be 1..${MAX_PATTERN} chars`;
  if (CATASTROPHIC.test(rule.pattern)) return 'pattern has a nested-quantifier (ReDoS) shape';
  try { new RegExp(rule.pattern); } catch { return 'pattern is not a valid regular expression'; }
  if (rule.severity != null && !(rule.severity in SEVERITY_WEIGHT)) return 'severity must be low|medium|high|critical';
  if (typeof rule.title !== 'string' || !rule.title.trim() || rule.title.length > 160) return 'title must be 1..160 chars';
  if (rule.advice != null && (typeof rule.advice !== 'string' || rule.advice.length > 400)) return 'advice must be max 400 chars';
  if (rule.paths != null && (typeof rule.paths !== 'string' || rule.paths.length > 200)) return 'paths must be a max 200 char substring or prefix';
  return null;
}

function compileCustomRules(rules) {
  const compiled = [];
  const warnings = [];
  const seen = new Set();
  for (const rule of Array.isArray(rules) ? rules.slice(0, MAX_RULES) : []) {
    const error = validateCustomRule(rule);
    if (error) { warnings.push(`custom rule ${rule?.id || '(no id)'} dropped: ${error}`); continue; }
    if (seen.has(rule.id)) { warnings.push(`custom rule ${rule.id} dropped: duplicate id`); continue; }
    seen.add(rule.id);
    const severity = rule.severity || 'medium';
    compiled.push({
      id: `custom:${rule.id}`, severity, weight: SEVERITY_WEIGHT[severity],
      pattern: new RegExp(rule.pattern),
      title: safeCommentText(rule.title, 160),
      advice: safeCommentText(rule.advice || 'Matches a custom rule defined in .gravion.json.', 400),
      paths: rule.paths || null,
    });
  }
  if (Array.isArray(rules) && rules.length > MAX_RULES) warnings.push(`custom rules capped at ${MAX_RULES}`);
  return { rules: compiled, warnings };
}

function applyCustomRules(files, compiledRules, { maxFindings = 20 } = {}) {
  const findings = [];
  const seen = new Set();
  for (const file of files || []) {
    const path = file.filename || '';
    if (!path || file.status === 'removed' || typeof file.patch !== 'string') continue;
    if (isSensitivePath(path)) continue;
    for (const rule of compiledRules || []) {
      if (rule.paths && !path.includes(rule.paths)) continue;
      for (const { line, text } of addedLineTexts(file.patch)) {
        if (/^\s*(\/\/|#|\*|\/\*|<!--)/.test(text)) continue;
        if (!rule.pattern.test(text.slice(0, 2000))) continue;
        const key = `${path}:${line}:${rule.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ path, line, rule: rule.id, severity: rule.severity,
          weight: rule.weight, title: rule.title, advice: rule.advice, custom: true });
      }
    }
  }
  const SEV = { critical: 4, high: 3, medium: 2, low: 1 };
  findings.sort((a, b) => (SEV[b.severity] || 0) - (SEV[a.severity] || 0) || b.weight - a.weight);
  const overflow = findings.slice(maxFindings);
  const overflowBySeverity = {};
  for (const f of overflow) overflowBySeverity[f.severity] = (overflowBySeverity[f.severity] || 0) + 1;
  return { findings: findings.slice(0, maxFindings), totalFindings: findings.length,
    overflowCount: overflow.length, overflowBySeverity };
}

module.exports = { MAX_RULES, validateCustomRule, compileCustomRules, applyCustomRules };
