'use strict';

const SENSITIVE_PATH = /(^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.pypirc|\.netrc|\.aws|\.ssh|\.kube|\.docker|secrets?(?:[-_.][^/]*)?|credentials?(?:[-_.][^/]*)?|id_(?:rsa|dsa|ecdsa|ed25519))(?:\/|$)|(^|\/)terraform\.tfstate(?:\.backup)?$|\.(?:pem|key|p8|p12|pfx|p7b|p7c|jks|keystore)$/i;

function isSensitivePath(path) {
  return SENSITIVE_PATH.test(String(path || ''));
}

function redactSecrets(value) {
  let text = String(value || '');
  const replacements = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]'],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED GITHUB TOKEN]'],
    [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED GITHUB TOKEN]'],
    [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED AWS KEY]'],
    [/\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g, '[REDACTED SLACK TOKEN]'],
    [/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED API KEY]'],
    [/((?:["'`]?(?:api[_-]?(?:key|token)|client[_-]?secret|secret[_-]?key|aws_secret_access_key|password|passwd|secret|token|access[_-]?token|auth[_-]?token|private[_-]?key)["'`]?)\s*[:=]\s*)(?:"[^"\r\n]{6,}"|'[^'\r\n]{6,}'|`[^`\r\n]{6,}`|[A-Za-z0-9+/=_-]{12,})/gi, '$1[REDACTED]'],
    [/(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+\/-]{12,}/gi, '$1[REDACTED]'],
  ];
  for (const [pattern, replacement] of replacements) text = text.replace(pattern, replacement);
  return text;
}

function clampText(value, maxChars) {
  const text = redactSecrets(value);
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n[TRUNCATED ${text.length - maxChars} characters]`;
}

function safeCommentText(value, maxChars = 1200) {
  return String(value || '')
    .replace(/@(?=[a-zA-Z0-9])/g, '@\u200b')
    .replace(/<!--/g, '&lt;!--')
    .replace(/-->/g, '--&gt;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .slice(0, maxChars);
}

module.exports = { isSensitivePath, redactSecrets, clampText, safeCommentText };
