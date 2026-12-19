'use strict';
const { redactSecrets } = require('./security');
function categorizeError(error) {
  const status = error?.status || error?.response?.status;
  const msg = String(error?.message || error || '').toLowerCase();
  if (status === 401 || status === 403 && /permission|forbidden/.test(msg)) return 'permission';
  if (status === 403 || status === 429 || /rate limit|secondary rate/.test(msg)) return 'rate_limit';
  if (status === 404) return 'not_found';
  if (status === 422) return 'validation';
  if (status >= 500) return 'upstream';
  if (/timeout|timed out|abort/.test(msg) || error?.name === 'TimeoutError') return 'timeout';
  if (/invalid json|malformed|schema/.test(msg)) return 'malformed_response';
  if (/network|fetch failed|econn|enotfound/.test(msg)) return 'network';
  return 'unknown';
}
function safeField(v) {
  if (typeof v === 'string') return redactSecrets(v).slice(0, 300);
  if (typeof v === 'number' || typeof v === 'boolean' || v == null) return v;
  return redactSecrets(JSON.stringify(v)).slice(0, 300);
}
function createLogger({ sink = (line) => console.log(line), base = {} } = {}) {
  const started = Date.now();
  function emit(level, event, fields = {}) {
    const record = { level, event: String(event).slice(0, 80), ts: new Date().toISOString(), durationMs: Date.now() - started };
    for (const [k, v] of Object.entries({ ...base, ...fields })) {
      if (/secret|token|password|authorization|diff|patch|body/i.test(k)) continue;
      record[k] = safeField(v);
    }
    sink(JSON.stringify(record));
    return record;
  }
  return { info: (e, f) => emit('info', e, f), warn: (e, f) => emit('warn', e, f),
    error: (e, err, f = {}) => emit('error', e, { ...f, errorCategory: categorizeError(err), error: safeField(err?.message || err) }) };
}
function createMetrics() {
  const counters = new Map();
  return {
    inc(name, by = 1) { counters.set(name, (counters.get(name) || 0) + by); },
    get(name) { return counters.get(name) || 0; },
    snapshot() { return Object.fromEntries([...counters.entries()].sort()); },
  };
}
module.exports = { categorizeError, createLogger, createMetrics, safeField };
