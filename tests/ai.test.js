'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getAiSettings, parseJsonContent, requestJson } = require('../src/ai');

test('AI is disabled unless both key and model are configured', () => {
  assert.equal(getAiSettings({ GRAVION_AI_API_KEY: 'key' }).enabled, false);
  assert.equal(getAiSettings({ GRAVION_AI_MODEL: 'model' }).enabled, false);
  assert.equal(getAiSettings({ GRAVION_AI_API_KEY: 'key', GRAVION_AI_MODEL: 'model', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' }).enabled, true);
});

test('remote AI endpoints must use HTTPS', () => {
  assert.equal(getAiSettings({ GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm', GRAVION_AI_API_BASE_URL: 'http://example.com/v1' }).secureBaseUrl, false);
  assert.equal(getAiSettings({ GRAVION_AI_API_KEY: 'k', GRAVION_AI_MODEL: 'm', GRAVION_AI_API_BASE_URL: 'http://localhost:8080/v1' }).secureBaseUrl, true);
});

test('JSON parser accepts fenced and plain JSON', () => {
  assert.deepEqual(parseJsonContent('```json\n{"ok":true}\n```'), { ok: true });
  assert.deepEqual(parseJsonContent('{"count":2}'), { count: 2 });
});

test('compatible response is parsed and auth header is supplied', async () => {
  let seen;
  const result = await requestJson({
    system: 'system', user: 'user',
    env: { GRAVION_AI_API_KEY: 'test-key', GRAVION_AI_MODEL: 'test-model', GRAVION_AI_API_BASE_URL: 'https://provider.example/v1' },
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }] }) };
    },
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(seen.url, 'https://provider.example/v1/chat/completions');
  assert.equal(seen.options.headers.authorization, 'Bearer test-key');
  assert.equal(JSON.parse(seen.options.body).model, 'test-model');
});

test('AI request safely no-ops without credentials', async () => {
  assert.equal(await requestJson({ system: 's', user: 'u', env: {} }), null);
});
