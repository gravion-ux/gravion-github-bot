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
    pattern: /\b(SELECT\b[^;]*\bFROM|INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM)\b[^;]*(\+|\$\{|%\(|format\(|\.format)/i,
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
  { id: 'vm-code-execution', severity: 'high', weight: 25,
    pattern: /\b(vm\.runIn(ThisContext|NewContext|Context)|runInNewContext)\s*\(/,
    title: 'Code executed in a VM context',
    advice: 'VM contexts are not a security boundary for untrusted code; use a real sandbox or a parser.' },
  { id: 'shell-true-spawn', severity: 'high', weight: 25,
    pattern: /\b(spawn|spawnSync|execFile|execFileSync)\s*\([^)]*shell\s*:\s*true/,
    title: 'Child process spawned with shell enabled',
    advice: 'Drop shell:true and pass an argument array so values cannot become shell syntax.' },
  { id: 'os-system-call', severity: 'high', weight: 25,
    pattern: /\b(os\.system|commands\.getoutput|subprocess\.(call|Popen|run)\s*\([^)]*shell\s*=\s*True)\b/,
    title: 'Shell command execution (Python)',
    advice: 'Use subprocess with an argument list and shell=False; validate every value.' },
  { id: 'sql-fstring', severity: 'high', weight: 25,
    pattern: /\b(execute|executemany|raw)\s*\(\s*f['"][^'"]*(SELECT|INSERT|UPDATE|DELETE)/i,
    title: 'SQL built with an f-string',
    advice: 'Use bound parameters (%s placeholders with a params tuple), never f-string SQL.' },
  { id: 'deprecated-cipher', severity: 'medium', weight: 15,
    pattern: /\b(createCipher|createDecipher)\s*\(|\b(DES|RC4|ECB)\b[^;\n]*(cipher|encrypt|Cipher)/i,
    title: 'Deprecated or weak cipher construction',
    advice: 'Use createCipheriv with AES-GCM (or ChaCha20-Poly1305) and a random IV per message.' },
  { id: 'insecure-cookie-flags', severity: 'medium', weight: 15,
    pattern: /\b(httpOnly|secure)\s*:\s*false\b|set-cookie[^;\n]*\b(session|auth|token)\b(?![^;\n]*httponly)/i,
    title: 'Session cookie without protective flags',
    advice: 'Set httpOnly, secure and sameSite on session/auth cookies.' },
  { id: 'fs-write-user-path', severity: 'high', weight: 25,
    pattern: /\b(writeFile|writeFileSync|createWriteStream|appendFile)\s*\([^)]*(req\.|request\.|params|query|input|user)/,
    title: 'File written to a user-controlled path',
    advice: 'Resolve the destination inside an allowlisted directory and reject traversal outside it.' },
  { id: 'redos-nested-quantifier', severity: 'medium', weight: 15,
    pattern: /\/[^/\n]*\([^)]*[+*]\)[+*][^/\n]*\//,
    title: 'Regex with nested quantifiers (ReDoS risk)',
    advice: 'Rewrite the pattern without nested quantifiers and cap input length before matching.' },
];

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|fixtures?)(\/|\.|$)/i;
// Real-repo precision measurement (own repos, Dec 2026) showed every
// false positive came from intentional sample code and prose: benchmark
// fixtures, docs examples and data files. Those paths keep only the
// secret rule, like tests.
const SAMPLE_PATH = /(^|\/)(benchmarks?|examples?|samples?|demo)(\/|\.|$)|benchmark[^/]*\.(js|py)$/i;
const DOCS_PATH = /\.(md|mdx|rst|txt)$/i;
const DATA_PATH = /\.(json|ya?ml|toml|csv|lock)$/i;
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
    const isTest = TEST_PATH.test(path) || SAMPLE_PATH.test(path) || DOCS_PATH.test(path) || DATA_PATH.test(path);
    for (const { line, text } of addedLineTexts(file.patch)) {
      if (COMMENT_LINE.test(text)) continue;
      // Rule-definition metadata (id/title/advice lines) describes a
      // pattern in prose; it is not the pattern being used.
      if (/^\s*[{,]?\s*(id|title|advice|description)\s*:/.test(text)) continue;
      const codeText = stripRegexLiterals(text);
      const suppressed = suppressionFor(text);
      for (const rule of RULES) {
        if (isTest && rule.id !== 'secret-like-assignment') continue;
        if (suppressed === 'all' || suppressed === rule.id) continue;
        // The ReDoS rule inspects the regex literal itself, so it runs
        // on the original line; every other rule runs on stripped code.
        if (!rule.pattern.test(rule.id === 'redos-nested-quantifier' ? text : codeText)) continue;
        if (isFalsePositive(rule.id, text, isTest)) continue;
        const key = `${path}:${line}:${rule.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ path, line, rule: rule.id, severity: rule.severity, weight: rule.weight, title: rule.title, advice: rule.advice });
      }
    }
  }
  const SEV = { critical: 4, high: 3, medium: 2, low: 1 };
  findings.sort((a, b) => (SEV[b.severity] || 0) - (SEV[a.severity] || 0) || b.weight - a.weight ||
    String(a.path).localeCompare(String(b.path)) || a.line - b.line);
  const score = Math.min(100, findings.reduce((sum, f) => sum + f.weight, 0));
  const shown = findings.slice(0, maxFindings);
  const overflow = findings.slice(maxFindings);
  const overflowBySeverity = {};
  for (const f of overflow) overflowBySeverity[f.severity] = (overflowBySeverity[f.severity] || 0) + 1;
  return { findings: shown, totalFindings: findings.length, score,
    overflowCount: overflow.length, overflowBySeverity };
}

// Remove regex literals (preceded by :, ,, (, =, [ or return) so a line
// that defines a detection pattern does not match the pattern it defines.
// Division is left alone: a slash after an identifier/number/closing
// bracket is not treated as a regex start.
function stripRegexLiterals(text) {
  return String(text || '').replace(
    /(^|[:=,(\[!&|?{};]|\breturn)\s*\/(?:\\.|[^\/\\\n])+\/[gimsuy]*/g, '$1/…/');
}

// Inline suppression: `gravion-ignore` silences every rule on the line,
// `gravion-ignore:<rule-id>` silences one. Suppression is explicit and
// greppable, never silent configuration drift.
function suppressionFor(text) {
  const m = String(text || '').match(/gravion-ignore(?::([a-z0-9-]+))?\b/i);
  if (!m) return null;
  return m[1] ? m[1].toLowerCase() : 'all';
}

const PLACEHOLDER_SECRET = /(example|changeme|change-me|placeholder|your[-_]|xxxx|\.\.\.|<[^>]+>|process\.env|os\.environ|getenv|config\.|settings\.)|sk-(test|fake|example|dummy)|test[-_](key|secret|token)|fake[-_]|dummy[-_]|1234567890abcdef/i;
const SANITIZED = /(DOMPurify|sanitize|escapeHtml|encodeURIComponent|textContent)/;
// Precision guards: patterns that look risky but carry their mitigation
// on the same line are not findings.
function isFalsePositive(ruleId, text, samplePath = false) {
  const t = String(text || '');
  if (ruleId === 'secret-like-assignment' && PLACEHOLDER_SECRET.test(t)) return true;
  // In test/sample/docs/data paths, sequential sample values are fixtures,
  // not credentials. The same value in production code still flags.
  if (ruleId === 'secret-like-assignment' && samplePath &&
      /(abcdefgh|12345678|87654321|qwerty)/i.test(t)) return true;
  // A secret assignment nested inside a quoted string in a test file is
  // fixture data for the scanner itself, not a committed credential.
  if (ruleId === 'secret-like-assignment' && samplePath &&
      /^\s*['"`][^'"`]*\b(api[_-]?key|secret|password|token)\b\s*[:=]/i.test(t)) return true;
  // Repeated-character sample values in fixtures are placeholders too.
  if (ruleId === 'secret-like-assignment' && samplePath &&
      /(['"])(\w)\2{11,}\1/.test(t)) return true;
  if (ruleId === 'xss-sink' && SANITIZED.test(t)) return true;
  if (ruleId === 'sql-string-building' && /\?|%s|:\w+/.test(t) && !/(\+|\$\{|format\()/.test(t)) return true;
  if (ruleId === 'dynamic-code-eval' && /JSON\.parse/.test(t)) return true;
  if (ruleId === 'debug-mode-enabled' && /(process\.env|NODE_ENV|environ|getenv)/.test(t)) return true;
  if (ruleId === 'insecure-randomness' && /(randomUUID|randomBytes|getRandomValues)/.test(t)) return true;
  return false;
}

module.exports = { RULES, addedLineTexts, scanFiles, suppressionFor, isFalsePositive, stripRegexLiterals };
