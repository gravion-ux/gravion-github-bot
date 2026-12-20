'use strict';

const LIMIT_CAPS = Object.freeze({
  staleDays: 365,
  maxStaleRemindersPerSweep: 10,
  maxSweepItems: 100,
  maxReviewFiles: 1000,
  maxDiffChars: 400000,
  maxInlineFindings: 100,
  maxScanFindings: 200,
  maxAiChunks: 24,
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
    dependencySummaries: true,
    mergeConflictNotices: true,
    repoHealth: false,
    duplicateIssueHints: true,
    discussions: true,
    reviewCoverage: false,
    repoContext: true,
    suggestedFixes: true,
    customRules: true,
    repoIndex: true,
    weeklyDigest: false,
    pathLabels: true,
    reviewerSuggestions: false,
  }),
  dryRun: false,
  limits: Object.freeze({
    staleDays: 21,
    maxStaleRemindersPerSweep: 3,
    maxSweepItems: 20,
    maxReviewFiles: 300,
    maxDiffChars: 60000,
    maxInlineFindings: 8,
    maxScanFindings: 50,
    maxAiChunks: 12,
    maxCommentsPerRun: 10,
  }),
  review: Object.freeze({
    minimumConfidence: 0.78,
    verifyFindings: true,
    includeLowSeverity: false,
    profile: 'balanced',
    customRules: Object.freeze([]),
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
  if (['fast','balanced','deep','security'].includes(source.review?.profile)) review.profile = source.review.profile;
  if (Array.isArray(source.review?.customRules)) review.customRules = source.review.customRules.slice(0, 50);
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


function validateConfig(input = {}) {
  const errors = [], warnings = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['config must be an object'], warnings };
  for (const key of Object.keys(input)) if (!['version','features','limits','review','dryRun'].includes(key)) warnings.push(`unknown key: ${key}`);
  if (input.review?.profile && !['fast','balanced','deep','security'].includes(input.review.profile)) errors.push('review.profile must be fast|balanced|deep|security');
  if (input.review?.customRules != null && !Array.isArray(input.review.customRules)) errors.push('review.customRules must be an array');
  if (Array.isArray(input.review?.customRules) && input.review.customRules.length > 50) warnings.push('review.customRules capped at 50');
  if (input.review?.minimumConfidence != null && (input.review.minimumConfidence < 0 || input.review.minimumConfidence > 1)) errors.push('review.minimumConfidence must be 0..1');
  for (const [k,v] of Object.entries(input.limits || {})) {
    if (!(k in LIMIT_CAPS)) warnings.push(`unknown limit: ${k}`);
    else if (!Number.isInteger(v) || v <= 0) errors.push(`limits.${k} must be a positive integer`);
    else if (v > LIMIT_CAPS[k]) warnings.push(`limits.${k} capped at ${LIMIT_CAPS[k]}`);
  }
  for (const [k,v] of Object.entries(input.features || {})) {
    if (!(k in DEFAULT_CONFIG.features)) warnings.push(`unknown feature: ${k}`);
    else if (typeof v !== 'boolean') errors.push(`features.${k} must be boolean`);
  }
  return { ok: errors.length === 0, errors, warnings };
}
module.exports = { DEFAULT_CONFIG, LIMIT_CAPS, mergeConfig, loadConfig, validateConfig };
