'use strict';

const { redactSecrets, clampText, validateProviderUrl, wrapUntrusted } = require('./security');

function parseJsonContent(content) {
  if (typeof content !== 'string') throw new Error('AI response content was not text');
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); } catch { throw new Error('AI provider returned invalid JSON'); }
}

function getAiSettings(env = process.env) {
  const apiKey = env.GRAVION_AI_API_KEY || '';
  const model = env.GRAVION_AI_MODEL || '';
  const baseUrl = (env.GRAVION_AI_API_BASE_URL || '').replace(/\/+$/, '');
  let secureBaseUrl = false;
  try {
    const parsed = new URL(baseUrl);
    secureBaseUrl = validateProviderUrl(baseUrl, { allowLocalhost: true }).ok;
  } catch { secureBaseUrl = false; }
  const timeoutMs = Math.min(60000, Math.max(5000, Number(env.GRAVION_AI_TIMEOUT_MS) || 30000));
  const maxTokens = Math.min(4000, Math.max(256, Number(env.GRAVION_AI_MAX_TOKENS) || 1600));
  return { enabled: Boolean(apiKey && model && secureBaseUrl), secureBaseUrl, apiKey, model, baseUrl, timeoutMs, maxTokens };
}

function safeProviderError(error, apiKey) {
  let message = String(error?.message || error || 'AI request failed');
  if (apiKey) message = message.split(apiKey).join('[REDACTED]');
  return redactSecrets(message).slice(0, 220);
}
function retryAfterMs(response) {
  const raw = response?.headers?.get?.('retry-after');
  const seconds = raw == null || raw === '' ? NaN : Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(5000, seconds * 1000);
  return 350;
}
const MAX_RESPONSE_BYTES = 512 * 1024;
async function readProviderJson(response) {
  const declared = Number(response?.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    throw new Error('AI provider response exceeded the size limit');
  }
  let raw;
  if (typeof response.text === 'function') {
    raw = await response.text();
    if (raw.length > MAX_RESPONSE_BYTES) throw new Error('AI provider response exceeded the size limit');
  }
  let data;
  try { data = raw != null ? JSON.parse(raw) : await response.json(); }
  catch { throw new Error('AI provider returned a non-JSON response'); }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('AI provider returned an empty or malformed response');
  const parsed = parseJsonContent(content);
  const usage = data?.usage && typeof data.usage === 'object' ? {
    promptTokens: Number(data.usage.prompt_tokens) || 0,
    completionTokens: Number(data.usage.completion_tokens) || 0,
    totalTokens: Number(data.usage.total_tokens) || 0,
  } : null;
  return { data: parsed, usage };
}
// Bounded concurrency so parallel events cannot stampede the provider.
let inFlight = 0;
const waiters = [];
async function withConcurrency(limit, fn) {
  if (inFlight >= limit) await new Promise((resolve) => waiters.push(resolve));
  inFlight += 1;
  try { return await fn(); }
  finally { inFlight -= 1; const next = waiters.shift(); if (next) next(); }
}
async function requestJsonWithUsage(args) {
  const started = Date.now();
  if (!getAiSettings(args.env || process.env).enabled) return null;
  const models = [args.model || getAiSettings(args.env || process.env).model,
    (args.env || process.env).GRAVION_AI_FALLBACK_MODEL].filter(Boolean);
  let lastError;
  for (const model of [...new Set(models)]) {
    try {
      const result = await withConcurrency(2, () => requestJsonOnce({ ...args, model }));
      if (!result) return null;
      return { ...result, model, latencyMs: Date.now() - started,
        estimatedCostUsd: estimateCost(result.usage, args.env || process.env) };
    } catch (error) { lastError = error; if (error?.status === 429) break; }
  }
  throw lastError;
}
function estimateCost(usage, env = process.env) {
  const per1k = Number(env.GRAVION_AI_COST_PER_1K_TOKENS_USD);
  if (!usage || !Number.isFinite(per1k) || per1k < 0) return null;
  return Number(((usage.totalTokens / 1000) * per1k).toFixed(6));
}
async function requestJson(args) {
  const result = await requestJsonWithUsage(args);
  return result ? result.data : null;
}
async function requestJsonOnce({ system, user, model, env = process.env, fetchImpl = globalThis.fetch, core = { warning() {} } }) {
  const settings = getAiSettings(env);
  if (!settings.enabled) return null;
  if (!settings.secureBaseUrl) throw new Error('AI provider URL must use HTTPS (HTTP is allowed only for localhost testing)');
  if (typeof fetchImpl !== 'function') throw new Error('This Node runtime does not provide fetch');

  const messages = [
    { role: 'system', content: redactSecrets(system) },
    { role: 'user', content: wrapUntrusted('github-content', user, 32000) },
  ];
  const payload = {
    model: model || settings.model,
    messages,
    temperature: 0.1,
    max_tokens: settings.maxTokens,
    response_format: { type: 'json_object' },
  };

  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(`${settings.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${settings.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(settings.timeoutMs), redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        const error = new Error('AI provider attempted a redirect; blocked for SSRF safety');
        error.status = response.status; throw error;
      }
      if (!response.ok) {
        const error = new Error(response.status === 429
          ? 'AI provider rate limit reached (HTTP 429); deterministic fallback will be used'
          : `AI provider returned HTTP ${response.status}`);
        error.status = response.status;
        error.retryAfterMs = retryAfterMs(response);
        if (response.status === 429 || response.status >= 500) throw error;
        if (response.status === 400 && payload.response_format) {
          delete payload.response_format;
          const fallback = await fetchImpl(`${settings.baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${settings.apiKey}`, 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(settings.timeoutMs), redirect: 'manual',
          });
          if (!fallback.ok) {
            const fallbackError = new Error(`AI provider returned HTTP ${fallback.status}`);
            fallbackError.status = fallback.status;
            throw fallbackError;
          }
          return readProviderJson(fallback);
        }
        throw error;
      }
      return readProviderJson(response);
    } catch (error) {
      lastError = error;
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      if (timedOut) lastError = new Error(`AI provider timed out after ${settings.timeoutMs}ms; deterministic fallback will be used`);
      const retryable = error?.status === 429 || error?.status >= 500 || timedOut || error?.name === 'TypeError';
      if (!retryable || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, error?.retryAfterMs ?? 350));
    }
  }
  const safe = new Error(safeProviderError(lastError, settings.apiKey));
  if (lastError?.status) safe.status = lastError.status;
  core.warning?.(`AI request failed safely: ${safe.message}`);
  throw safe;
}

module.exports = { parseJsonContent, getAiSettings, requestJson, requestJsonWithUsage, estimateCost, safeProviderError, retryAfterMs, MAX_RESPONSE_BYTES };
