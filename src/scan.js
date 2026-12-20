'use strict';

// Deterministic added-line security scan. No AI service needed, contributor
// code is only read as diff text through the GitHub API, never executed.
// Findings name a category and line only; secret values are never echoed.

const { isSensitivePath } = require('./security');

const RULES = [
  { id: 'dynamic-code-eval', severity: 'high', weight: 25,
    pattern: /\b(eval|Function)\s*\(/,
    title: 'Dynamic code execution introduced',
    advice: 'Avoid eval/Function on any input that is not fully trusted; use a parser or explicit dispatch instead.' },
  { id: 'shell-command-concat', severity: 'high', weight: 25,
    pattern: /\b(exec|execSync|spawn|system|popen|shell_exec)\s*\([^)]*(\+|\$\{|%s|format\()/,
    title: 'Shell command built by string concatenation',
    advice: 'Pass arguments as an array without a shell, and validate every value that reaches the command.' },
  { id: 'sql-string-building', severity: 'high', weight: 25,
    pattern: /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM)\b[^;]*(\+|\$\{|%\(|format\(|\.format)/i,
    title: 'SQL query built by string interpolation',
    advice: 'Use parameterised queries / bound parameters instead of building SQL text with values.' },
  { id: 'xss-sink', severity: 'medium', weight: 15,
    pattern: /(\.innerHTML\s*=|document\.write\s*\(|dangerouslySetInnerHTML|v-html\s*=)/,
    title: 'HTML injection sink used',
    advice: 'Render text via textContent or a sanitizer; never inject untrusted markup directly.' },
  { id: 'tls-verification-disabled', severity: 'high', weight: 25,
    pattern: /(rejectUnauthorized\s*:\s*false|verify\s*=\s*False|CURLOPT_SSL_VERIFYPEER\s*,\s*(false|0)|InsecureSkipVerify\s*:\s*true)/,
    title: 'TLS certificate verification disabled',
    advice: 'Keep certificate verification on; pin a CA bundle if a private CA is required.' },
  { id: 'weak-crypto', severity: 'medium', weight: 15,
    pattern: /\b(createHash\(\s*['"](md5|sha1)['"]|hashlib\.(md5|sha1)\s*\(|MessageDigest\.getInstance\(\s*"(MD5|SHA-1)")/,
    title: 'Weak hash algorithm used',
    advice: 'Use SHA-256+ for integrity and a password KDF (bcrypt/argon2/scrypt) for passwords.' },
  { id: 'insecure-randomness', severity: 'medium', weight: 15,
    pattern: /(Math\.random\(\)[^;\n]*(token|secret|password|session|otp|key)|(token|secret|password|session|otp|key)[^;\n]*Math\.random\(\))/i,
    title: 'Insecure randomness near a secret/token',
    advice: 'Use a cryptographic RNG (crypto.randomBytes / secrets module) for tokens and secrets.' },
  { id: 'wildcard-cors', severity: 'medium', weight: 15,
    pattern: /(Access-Control-Allow-Origin['"]?\s*[:=,]\s*['"]\*|cors\(\s*\{\s*origin\s*:\s*['"]\*|allow_origins\s*=\s*\[\s*['"]\*)/,
    title: 'Wildcard CORS origin',
    advice: 'Restrict CORS to the exact origins that need access, especially with credentials.' },
  { id: 'secret-like-assignment', severity: 'high', weight: 30,
    pattern: /\b(api[_-]?key|client[_-]?secret|secret[_-]?key|access[_-]?token|private[_-]?key|password)\b\s*[:=]\s*['"][^'"]{12,}['"]/i,
    title: 'Possible hardcoded secret (value not shown)',
    advice: 'Move secrets to environment/secret storage and rotate anything that was committed.' },
  { id: 'ssrf-user-url', severity: 'medium', weight: 15,
    pattern: /\b(fetch|axios\.get|requests\.get|urllib\.request\.urlopen)\s*\(\s*(req\.|request\.|params|query|input|user)/,
    title: 'Server-side fetch of user-controlled URL',
    advice: 'Allowlist hosts/schemes and block private address ranges before fetching user URLs.' },
  { id: 'path-traversal-user-input', severity: 'high', weight: 25,
    pattern: /\b(readFile|readFileSync|createReadStream|sendFile|open)\s*\([^)]*(req\.|request\.|params|query|input|user)/,
    title: 'File path built from user-controlled input',
    advice: 'Resolve the path inside an allowlisted base directory and reject traversal outside it.' },
  { id: 'insecure-deserialization', severity: 'high', weight: 25,
    pattern: /\b(pickle\.loads?|yaml\.load\s*\((?![^)]*SafeLoader)|unserialize|Marshal\.load|ObjectInputStream)\b/,
    title: 'Unsafe deserialization of untrusted data',
    advice: 'Use a data-only format (JSON) or a safe loader; never deserialize untrusted bytes into objects.' },
  { id: 'jwt-verification-skipped', severity: 'high', weight: 25,
    pattern: /\b(jwt\.decode|jsonwebtoken\.decode|decode_token)\s*\(|algorithms?\s*[:=]\s*\[?\s*['"]none['"]/i,
    title: 'Token decoded without signature verification',
    advice: 'Verify the signature with an explicit algorithm allowlist; never accept alg=none or unverified claims.' },
  { id: 'open-redirect-user-input', severity: 'medium', weight: 15,
    pattern: /\b(res\.redirect|redirect|header\s*\(\s*['"]Location)\s*\(?\s*[^)]*(req\.|request\.|params|query|input|next|returnUrl)/i,
    title: 'Redirect target taken from user input',
    advice: 'Allowlist redirect destinations or require a relative path on the same origin.' },
  { id: 'xxe-parser', severity: 'high', weight: 25,
    pattern: /(DocumentBuilderFactory|SAXParserFactory|XMLReader|etree\.XMLParser\s*\((?![^)]*resolve_entities\s*=\s*False)|simplexml_load_(string|file))/,
    title: 'XML parser may resolve external entities',
    advice: 'Disable DTDs/external entities in the parser configuration before parsing untrusted XML.' },
  { id: 'timing-unsafe-secret-compare', severity: 'medium', weight: 15,
    pattern: /\b(token|secret|password|signature|api[_-]?key)\b[^;\n]*(===|==|!==|!=)[^;\n]*(req\.|request\.|params|query|input|provided|given)/i,
    title: 'Secret compared with a non-constant-time operator',
    advice: 'Compare secrets with a constant-time comparison (crypto.timingSafeEqual / hmac.compare_digest).' },
  { id: 'prototype-pollution-merge', severity: 'medium', weight: 15,
    pattern: /\b(Object\.assign|_\.merge|merge|extend|defaultsDeep)\s*\([^)]*(req\.|request\.|params|query|input|body)/,
    title: 'User input deep-merged into an object',
    advice: 'Reject __proto__/constructor/prototype keys before merging user-controlled objects.' },
  { id: 'debug-mode-enabled', severity: 'low', weight: 5,
    pattern: /\b(debug|DEBUG)\s*[:=]\s*(true|True|1)\b/,
    title: 'Debug mode enabled in code',
    advice: 'Drive debug mode from environment configuration and keep it off in production.' },
];

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|fixtures?)(\/|\.|$)/i;
const COMMENT_LINE = /^\s*(\/\/|#|\*|\/\*|<!--)/;

function addedLineTexts(patch) {
  const out = [];
  if (typeof patch !== 'string') return out;
  let current = 0;
  for (const line of patch.split('\n')) {
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) { current = Number(hunk[1]); continue; }
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('\\')) continue;
    if (line.startsWith('+')) { out.push({ line: current, text: line.slice(1) }); current += 1; }
    else if (line.startsWith(' ')) current += 1;
  }
  return out;
}

function scanFiles(files, { maxFindings = 10 } = {}) {
  const findings = [];
  const seen = new Set();
  for (const file of files || []) {
    const path = file.filename || '';
    if (!path || file.status === 'removed' || typeof file.patch !== 'string') continue;
    if (isSensitivePath(path)) {
      const key = `${path}:sensitive-path`;
      if (!seen.has(key)) {
        seen.add(key);
        findings.push({ path, line: 1, rule: 'sensitive-path', severity: 'high', weight: 30,
          title: 'Sensitive file changed (contents not shown)',
          advice: 'Confirm no real credential is committed; rotate it if it ever was.' });
      }
      continue;
    }
    const isTest = TEST_PATH.test(path);
    for (const { line, text } of addedLineTexts(file.patch)) {
      if (COMMENT_LINE.test(text)) continue;
      for (const rule of RULES) {
        if (isTest && rule.id !== 'secret-like-assignment') continue;
        if (!rule.pattern.test(text)) continue;
        const key = `${path}:${line}:${rule.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ path, line, rule: rule.id, severity: rule.severity, weight: rule.weight, title: rule.title, advice: rule.advice });
      }
    }
  }
  findings.sort((a, b) => b.weight - a.weight);
  const score = Math.min(100, findings.reduce((sum, f) => sum + f.weight, 0));
  return { findings: findings.slice(0, maxFindings), totalFindings: findings.length, score };
}

module.exports = { RULES, addedLineTexts, scanFiles };
