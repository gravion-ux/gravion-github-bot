'use strict';

const LIMIT_CAPS = Object.freeze({
  staleDays: 365,
  maxStaleRemindersPerSweep: 10,
  maxSweepItems: 100,
  maxReviewFiles: 50,
  maxDiffChars: 100000,
  maxInlineFindings: 20,
  maxCommentsPerRun: 50,
});

const DEFAULT_CONFIG = Object.freeze({
  version: 1,
  features: Object.freeze({
    welcomes: true,
    labels: true,
    staleReminders: true,
    aiIssueTriage: true,
    aiPullRequestReview: true,
    ciDiagnosis: true,
    securityScan: true,
    commands: true,
  }),
  dryRun: false,
  limits: Object.freeze({
    staleDays: 21,
    maxStaleRemindersPerSweep: 3,
    maxSweepItems: 20,
    maxReviewFiles: 30,
    maxDiffChars: 28000,
    maxInlineFindings: 8,
    maxCommentsPerRun: 10,
  }),
  review: Object.freeze({
    minimumConfidence: 0.78,
    verifyFindings: true,
    includeLowSeverity: false,
  }),
});

function mergeConfig(input = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const boolKeys = Object.keys(DEFAULT_CONFIG.features);
  const features = { ...DEFAULT_CONFIG.features };
  for (const key of boolKeys) {
    if (typeof source.features?.[key] === 'boolean') features[key] = source.features[key];
  }
  const limits = { ...DEFAULT_CONFIG.limits };
  for (const [key, fallback] of Object.entries(DEFAULT_CONFIG.limits)) {
    const value = source.limits?.[key];
    if (Number.isInteger(value) && value > 0) limits[key] = Math.min(value, LIMIT_CAPS[key]);
    else limits[key] = fallback;
  }
  const review = { ...DEFAULT_CONFIG.review };
  if (typeof source.review?.minimumConfidence === 'number') {
    review.minimumConfidence = Math.min(1, Math.max(0, source.review.minimumConfidence));
  }
  if (typeof source.review?.verifyFindings === 'boolean') review.verifyFindings = source.review.verifyFindings;
  if (typeof source.review?.includeLowSeverity === 'boolean') review.includeLowSeverity = source.review.includeLowSeverity;
  const dryRun = typeof source.dryRun === 'boolean' ? source.dryRun : false;
  return { version: 1, features, limits, review, dryRun };
}

async function loadConfig(github, owner, repo, core = { info() {}, warning() {} }) {
  try {
    if (!github?.rest?.repos?.getContent) return mergeConfig();
    const response = await github.rest.repos.getContent({ owner, repo, path: '.gravion.json' });
    const data = response.data;
    if (!data || data.type !== 'file' || typeof data.content !== 'string') return mergeConfig();
    const decoded = Buffer.from(data.content, 'base64').toString('utf8');
    return mergeConfig(JSON.parse(decoded));
  } catch (error) {
    if (error?.status !== 404 && error?.status !== 415) {
      core.warning?.(`Gravion config could not be loaded; defaults used: ${String(error.message || error).slice(0, 180)}`);
    }
    return mergeConfig();
  }
}

module.exports = { DEFAULT_CONFIG, LIMIT_CAPS, mergeConfig, loadConfig };
