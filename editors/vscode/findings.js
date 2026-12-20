'use strict';

// Pure mapping from Gravion CLI JSON findings to editor diagnostic data.
// Kept free of the editor API so it is unit-tested with the main suite.

const SEVERITY_TO_LEVEL = { critical: 'error', high: 'error', medium: 'warning', low: 'information' };

function findingsToDiagnostics(result) {
  const byPath = new Map();
  for (const finding of result?.findings || []) {
    if (!finding?.path || !Number.isInteger(finding.line) || finding.line < 1) continue;
    const diagnostic = {
      line: finding.line - 1, // editor lines are zero-based
      level: SEVERITY_TO_LEVEL[finding.severity] || 'warning',
      message: `${finding.title} — ${finding.advice}`,
      source: 'Gravion Bot',
      code: finding.rule || 'gravion',
    };
    if (!byPath.has(finding.path)) byPath.set(finding.path, []);
    byPath.get(finding.path).push(diagnostic);
  }
  return byPath;
}

function summarize(result) {
  const count = result?.findings?.length || 0;
  const blast = result?.blastRadius?.length || 0;
  return `Gravion review: ${count} finding(s), risk ${String(result?.risk?.level || 'low').toUpperCase()}, ` +
    `${blast} dependent file(s) in blast radius.`;
}

module.exports = { findingsToDiagnostics, summarize, SEVERITY_TO_LEVEL };
