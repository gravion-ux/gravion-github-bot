'use strict';

const { redactSecrets, clampText } = require('./security');

function parseJsonContent(content) {
  if (typeof content !== 'string') throw new Error('AI response content was not text');
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

function getAiSettings(env = process.env) {
  const apiKey = env.GRAVION_AI_API_KEY || '';
  const model = env.GRAVION_AI_MODEL || '';
  const baseUrl = (env.GRAVION_AI_API_BASE_URL || '').replace(/\/+$/, '');
  let secureBaseUrl = false;
  try {
    const parsed = new URL(baseUrl);
    secureBaseUrl = parsed.protocol === 'https:' || (parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname));
    secureBaseUrl = secureBaseUrl && !parsed.username && !parsed.password;
  } catch { secureBaseUrl = false; }
  const timeoutMs = Math.min(60000, Math.max(5000, Number(env.GRAVION_AI_TIMEOUT_MS) || 30000));
  const maxTokens = Math.min(4000, Math.max(256, Number(env.GRAVION_AI_MAX_TOKENS) || 1600));
  return { enabled: Boolean(apiKey && model && secureBaseUrl), secureBaseUrl, apiKey, model, baseUrl, timeoutMs, maxTokens };
}

async function requestJson({ system, user, model, env = process.env, fetchImpl = globalThis.fetch, core = { warning() {} } }) {
  const settings = getAiSettings(env);
  if (!settings.enabled) return null;
  if (!settings.secureBaseUrl) throw new Error('AI provider URL must use HTTPS (HTTP is allowed only for localhost testing)');
  if (typeof fetchImpl !== 'function') throw new Error('This Node runtime does not provide fetch');

  const messages = [
    { role: 'system', content: redactSecrets(system) },
    { role: 'user', content: clampText(user, 32000) },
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
        signal: AbortSignal.timeout(settings.timeoutMs),
      });
      if (!response.ok) {
        const error = new Error(`AI provider returned HTTP ${response.status}`);
        error.status = response.status;
        if (response.status === 429 || response.status >= 500) throw error;
        if (response.status === 400 && payload.response_format) {
          delete payload.response_format;
          const fallback = await fetchImpl(`${settings.baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${settings.apiKey}`, 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(settings.timeoutMs),
          });
          if (!fallback.ok) {
            const fallbackError = new Error(`AI provider returned HTTP ${fallback.status}`);
            fallbackError.status = fallback.status;
            throw fallbackError;
          }
          const fallbackData = await fallback.json();
          return parseJsonContent(fallbackData?.choices?.[0]?.message?.content);
        }
        throw error;
      }
      const data = await response.json();
      return parseJsonContent(data?.choices?.[0]?.message?.content);
    } catch (error) {
      lastError = error;
      const retryable = error?.status === 429 || error?.status >= 500 || error?.name === 'TimeoutError' || error?.name === 'TypeError';
      if (!retryable || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  core.warning?.(`AI request failed safely: ${String(lastError?.message || lastError).slice(0, 220)}`);
  throw lastError || new Error('AI request failed');
}

module.exports = { parseJsonContent, getAiSettings, requestJson };
