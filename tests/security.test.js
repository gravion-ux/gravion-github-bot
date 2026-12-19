'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isSensitivePath, redactSecrets, clampText, safeCommentText } = require('../src/security');

test('sensitive files are excluded from model context', () => {
  assert.equal(isSensitivePath('.env'), true);
  assert.equal(isSensitivePath('config/.env.production'), true);
  assert.equal(isSensitivePath('certs/server.pem'), true);
  assert.equal(isSensitivePath('config/secret_store.yaml'), true);
  assert.equal(isSensitivePath('.aws/credentials'), true);
  assert.equal(isSensitivePath('.docker/config.json'), true);
  assert.equal(isSensitivePath('infra/terraform.tfstate'), true);
  assert.equal(isSensitivePath('.ssh/id_ed25519'), true);
  assert.equal(isSensitivePath('src/server.js'), false);
});

test('known credentials and key assignments are redacted', () => {
  const source = 'token=\"super-secret-value-123\" {\"password\": \"json-secret-value-456\"} API_KEY=unquotedSecretValue123 ghp_abcdefghijklmnopqrstuvwxyz1234567890 AKIA1234567890ABCDEF';
  const output = redactSecrets(source);
  assert.equal(output.includes('super-secret-value-123'), false);
  assert.equal(output.includes('json-secret-value-456'), false);
  assert.equal(output.includes('unquotedSecretValue123'), false);
  assert.equal(output.includes('ghp_abcdefghijklmnopqrstuvwxyz1234567890'), false);
  assert.equal(output.includes('AKIA1234567890ABCDEF'), false);
  assert.match(output, /REDACTED/);
});

test('clampText applies a strict length limit after scrubbing', () => {
  assert.ok(clampText('x'.repeat(100), 20).length < 100);
});


test('AI-authored comment text cannot trigger mentions or forge hidden markers', () => {
  const safe = safeCommentText('@everyone <!-- gravion-bot:welcome-issue --> <script>');
  assert.ok(!safe.startsWith('@everyone'));
  assert.ok(!safe.includes('<!--'));
  assert.ok(safe.includes('&lt;!--'));
  assert.ok(!safe.includes('<script>'));
  assert.ok(safe.includes('&lt;script&gt;'));
});
