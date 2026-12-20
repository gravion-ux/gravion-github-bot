'use strict';
const PROFILES = Object.freeze({
  fast: Object.freeze({ minimumConfidence: 0.85, maxFindings: 5, verifier: false, adjudication: false, maxDiffChars: 24000, chunkFiles: 20, chunkChars: 16000 }),
  balanced: Object.freeze({ minimumConfidence: 0.78, maxFindings: 8, verifier: true, adjudication: false, maxDiffChars: 60000, chunkFiles: 40, chunkChars: 24000 }),
  deep: Object.freeze({ minimumConfidence: 0.7, maxFindings: 12, verifier: true, adjudication: true, maxDiffChars: 160000, chunkFiles: 50, chunkChars: 32000 }),
  security: Object.freeze({ minimumConfidence: 0.72, maxFindings: 12, verifier: true, adjudication: true, securityOnly: true, maxDiffChars: 160000, chunkFiles: 50, chunkChars: 32000 }),
});
const SECURITY_CATEGORIES = new Set(['security','auth','authentication','authorization','injection','xss','ssrf','secret','crypto','path-traversal','command-injection','sql-injection','access-control']);
function isSecurityFinding(f) {
  const cat = String(f.category || '').toLowerCase();
  if (SECURITY_CATEGORIES.has(cat)) return true;
  return /\b(security|injection|xss|ssrf|auth|secret|token|password|traversal|vulnerab|exploit|permission|access control)\b/i
    .test(`${f.title || ''} ${f.body || ''}`);
}
function profile(name) { return PROFILES[name] || PROFILES.balanced; }
function findingKey(f) { return `${f.path}:${f.line}:${String(f.title || '').toLowerCase().replace(/\W+/g, ' ').trim()}`; }
function dedupeFindings(findings) {
  const seen = new Set(); const out = [];
  for (const f of findings || []) {
    const exact = findingKey(f);
    // Same line reworded, or same title within 3 lines, is one finding.
    const sameLine = `${f.path}:${f.line}`;
    const title = String(f.title || '').toLowerCase().replace(/\W+/g, ' ').trim();
    const near = out.some((o) => o.path === f.path && Math.abs(o.line - f.line) <= 3 &&
      String(o.title || '').toLowerCase().replace(/\W+/g, ' ').trim() === title);
    if (seen.has(exact) || seen.has(sameLine) || near) continue;
    seen.add(exact); seen.add(sameLine); out.push(f);
  }
  return out;
}
function validateExactLine(finding, addedLines) {
  const lines = addedLines?.get ? addedLines.get(finding.path) : addedLines?.[finding.path];
  if (!lines) return { ok: false, reason: 'path not in diff' };
  const set = lines instanceof Set ? lines : new Set(lines);
  return set.has(finding.line) ? { ok: true } : { ok: false, reason: 'line is not an added line' };
}
function classifyFinding(f) {
  const text = `${f.title || ''} ${f.detail || ''}`.toLowerCase();
  if (/\b(style|naming|format|lint|typo|comment wording)\b/.test(text)) return 'style';
  if (/\b(might|maybe|could possibly|speculative|unclear)\b/.test(text) || (f.confidence ?? 1) < 0.6) return 'speculative';
  if (/\b(risk|potential|may allow|hardening)\b/.test(text)) return 'potential_risk';
  return 'confirmed_defect';
}
function scoreFinding(f) {
  const sev = { critical: 1, high: 0.85, medium: 0.6, low: 0.35 }[f.severity] ?? 0.5;
  const conf = Math.min(1, Math.max(0, f.confidence ?? 0.5));
  return Number((sev * 0.55 + conf * 0.45).toFixed(3));
}
module.exports = { PROFILES, profile, findingKey, dedupeFindings, validateExactLine, classifyFinding, scoreFinding, isSecurityFinding, SECURITY_CATEGORIES };
