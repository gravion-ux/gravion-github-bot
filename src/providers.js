'use strict';
const { validateProviderUrl } = require('./security');
function backoffDelay(attempt, { baseMs = 350, maxMs = 8000, retryAfterMs = null, jitter = 0 } = {}) {
  if (retryAfterMs != null && Number.isFinite(retryAfterMs)) return Math.min(maxMs, Math.max(0, retryAfterMs));
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(exp * (1 + Math.min(0.5, Math.max(0, jitter))));
}
function estimateTokens(text) { return Math.ceil(String(text || '').length / 4); }
function createUsageLedger({ pricePer1kTokens = 0 } = {}) {
  let calls = 0, inputTokens = 0, outputTokens = 0, failures = 0;
  return {
    record({ input = '', output = '', ok = true } = {}) {
      calls += 1; if (!ok) failures += 1;
      inputTokens += estimateTokens(input); outputTokens += estimateTokens(output);
    },
    snapshot() { const total = inputTokens + outputTokens;
      return { calls, failures, inputTokens, outputTokens, totalTokens: total,
        estimatedCost: Number(((total / 1000) * pricePer1kTokens).toFixed(6)) }; },
  };
}
function validateFindingsResponse(data) {
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, errors: ['response is not an object'] };
  if (data.findings != null && !Array.isArray(data.findings)) errors.push('findings is not an array');
  for (const [i, f] of (Array.isArray(data.findings) ? data.findings : []).entries()) {
    if (!f || typeof f !== 'object') { errors.push(`findings[${i}] is not an object`); continue; }
    if (typeof f.path !== 'string' || !f.path) errors.push(`findings[${i}].path missing`);
    if (!Number.isInteger(f.line) || f.line < 1) errors.push(`findings[${i}].line invalid`);
    if (typeof f.title !== 'string' || !f.title.trim()) errors.push(`findings[${i}].title missing`);
    if (f.confidence != null && (typeof f.confidence !== 'number' || f.confidence < 0 || f.confidence > 1)) errors.push(`findings[${i}].confidence out of range`);
  }
  return { ok: errors.length === 0, errors };
}
function providerHealth({ baseUrl, model, apiKey } = {}) {
  const url = validateProviderUrl(baseUrl || '');
  return { configured: Boolean(model && apiKey), model: model || null, urlOk: url.ok, urlReason: url.reason || null,
    host: url.host || null };
}
async function withFallback(providers, fn) {
  const errors = [];
  for (const provider of providers) {
    try { return { provider, result: await fn(provider), errors }; }
    catch (error) { errors.push({ provider, status: error?.status || null, category: error?.name || 'Error' });
      if (error?.status && error.status < 500 && error.status !== 429) break; }
  }
  const err = new Error('All AI providers failed safely'); err.attempts = errors; throw err;
}
module.exports = { backoffDelay, estimateTokens, createUsageLedger, validateFindingsResponse, providerHealth, withFallback };
