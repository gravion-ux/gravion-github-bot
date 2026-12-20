'use strict';
const { categorizeError } = require('./observability');
function isRetryable(error, { idempotent = true } = {}) {
  if (!idempotent) return false;
  const cat = categorizeError(error);
  return ['rate_limit', 'upstream', 'timeout', 'network'].includes(cat);
}
async function retrySafe(fn, { attempts = 3, idempotent = true, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), baseMs = 200 } = {}) {
  let last;
  for (let i = 0; i < attempts; i += 1) {
    try { return await fn(i); } catch (error) {
      last = error;
      if (!isRetryable(error, { idempotent }) || i === attempts - 1) throw error;
      const retryAfter = Number(error?.retryAfterMs) ||
        Number(error?.response?.headers?.['retry-after']) * 1000 || 0;
      await sleep(Math.min(10000, Math.max(baseMs * 2 ** i, retryAfter || 0)));
    }
  }
  throw last;
}
module.exports = { isRetryable, retrySafe };
