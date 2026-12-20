'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeConfig, loadConfig } = require('../src/config');

test('config values are merged and clamped to safe limits', () => {
  const config = mergeConfig({
    features: { aiPullRequestReview: false, welcomes: 'no' },
    limits: { maxDiffChars: 1000000, maxReviewFiles: -2, maxSweepItems: 10000, maxInlineFindings: 999, maxStaleRemindersPerSweep: 999 },
    review: { minimumConfidence: 2 },
  });
  assert.equal(config.features.aiPullRequestReview, false);
  assert.equal(config.features.welcomes, true);
  assert.equal(config.limits.maxDiffChars, 400000);
  assert.equal(config.limits.maxReviewFiles, 300);
  assert.equal(config.limits.maxSweepItems, 100);
  assert.equal(config.limits.maxInlineFindings, 100);
  assert.equal(config.limits.maxStaleRemindersPerSweep, 10);
  assert.equal(config.review.minimumConfidence, 1);
});

test('config loader falls back cleanly when .gravion.json is absent', async () => {
  const config = await loadConfig({ rest: { repos: { getContent: async () => { const error = new Error('not found'); error.status = 404; throw error; } } } }, 'owner', 'repo');
  assert.equal(config.features.aiPullRequestReview, true);
});
