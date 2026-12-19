'use strict';
const { categorizeError } = require('./observability');
async function paginate(fetchPage, { maxPages = 10, maxItems = 500 } = {}) {
  const items = []; let page = 1;
  while (page <= maxPages && items.length < maxItems) {
    const batch = await fetchPage(page);
    if (!Array.isArray(batch) || batch.length === 0) break;
    items.push(...batch.slice(0, maxItems - items.length));
    page += 1;
  }
  return items;
}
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
      await sleep(Math.min(5000, baseMs * 2 ** i));
    }
  }
  throw last;
}
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length); let next = 0;
  async function worker() {
    while (next < items.length) { const i = next; next += 1;
      try { results[i] = { ok: true, value: await fn(items[i], i) }; }
      catch (error) { results[i] = { ok: false, category: categorizeError(error) }; } }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, worker));
  return results;
}
function createEventDedupe(capacity = 500) {
  const seen = new Map();
  return {
    check(id) { if (!id) return false; if (seen.has(id)) return true;
      seen.set(id, true); if (seen.size > capacity) seen.delete(seen.keys().next().value); return false; },
    size() { return seen.size; },
  };
}
module.exports = { paginate, isRetryable, retrySafe, mapLimit, createEventDedupe };
