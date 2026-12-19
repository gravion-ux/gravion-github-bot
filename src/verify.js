'use strict';
const PROFILES = Object.freeze({
  fast: Object.freeze({ minimumConfidence: 0.85, maxFindings: 5, verifier: false, adjudication: false }),
  balanced: Object.freeze({ minimumConfidence: 0.78, maxFindings: 8, verifier: true, adjudication: false }),
  deep: Object.freeze({ minimumConfidence: 0.7, maxFindings: 12, verifier: true, adjudication: true }),
  security: Object.freeze({ minimumConfidence: 0.72, maxFindings: 12, verifier: true, adjudication: true, securityOnly: true }),
});
function profile(name) { return PROFILES[name] || PROFILES.balanced; }
function findingKey(f) { return `${f.path}:${f.line}:${String(f.title || '').toLowerCase().replace(/\W+/g, ' ').trim()}`; }
function dedupeFindings(findings) {
  const seen = new Set(); const out = [];
  for (const f of findings || []) { const k = findingKey(f); if (!seen.has(k)) { seen.add(k); out.push(f); } }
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
module.exports = { PROFILES, profile, findingKey, dedupeFindings, validateExactLine, classifyFinding, scoreFinding };
