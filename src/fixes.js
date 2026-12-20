'use strict';

// Deterministic one-click suggested fixes. A suggestion is produced only
// when a mechanical, semantics-preserving rewrite of the exact added line
// exists; anything needing judgement returns null instead of a guess.
// Suggestions are single-line, secret-free and fence-safe so they can be
// embedded in a GitHub ```suggestion block that applies with one click.

const { redactSecrets } = require('./security');

const TRANSFORMS = [
  { rule: 'tls-verification-disabled',
    apply: (line) => line
      .replace(/rejectUnauthorized\s*:\s*false/, 'rejectUnauthorized: true')
      .replace(/verify\s*=\s*False/, 'verify=True')
      .replace(/InsecureSkipVerify\s*:\s*true/, 'InsecureSkipVerify: false') },
  { rule: 'debug-mode-enabled',
    apply: (line) => line.replace(/\b(debug|DEBUG)(\s*[:=]\s*)(true|True|1)\b/,
      (m, name, sep, value) => `${name}${sep}${value === 'True' ? 'False' : value === '1' ? '0' : 'false'}`) },
  { rule: 'weak-crypto',
    apply: (line) => line
      .replace(/createHash\(\s*(['"])(md5|sha1)\1/, "createHash('sha256'")
      .replace(/hashlib\.(md5|sha1)\s*\(/, 'hashlib.sha256(')
      .replace(/MessageDigest\.getInstance\(\s*"(MD5|SHA-1)"/, 'MessageDigest.getInstance("SHA-256"') },
  { rule: 'xss-sink',
    apply: (line) => line.replace(/\.innerHTML(\s*=)/, '.textContent$1') },
];

function suggestFix(lineText, ruleId = null) {
  if (typeof lineText !== 'string' || !lineText.trim()) return null;
  if (lineText.includes('```') || lineText.length > 400) return null;
  // Never echo a line that carries a secret-like value into a suggestion.
  if (redactSecrets(lineText) !== lineText) return null;
  const candidates = ruleId ? TRANSFORMS.filter((t) => t.rule === ruleId) : TRANSFORMS;
  for (const transform of candidates) {
    const fixed = transform.apply(lineText);
    if (fixed !== lineText && !fixed.includes('```')) {
      return { rule: transform.rule, replacement: fixed };
    }
  }
  return null;
}

function suggestionBlock(lineText, ruleId = null) {
  const fix = suggestFix(lineText, ruleId);
  if (!fix) return '';
  return `\n\nOne-click fix:\n\n\`\`\`suggestion\n${fix.replacement}\n\`\`\``;
}

module.exports = { TRANSFORMS, suggestFix, suggestionBlock };
