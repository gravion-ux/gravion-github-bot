'use strict';

// Full repo index for the PR review path. The CLI already builds a bounded
// symbol/import index from local files; this module builds the same index
// from the GitHub API so hosted reviews get blast-radius context too.
// Hard budgets everywhere: tree entries, fetched files, bytes per file and
// concurrency are capped, sensitive paths are never fetched, contributor
// code is read as text only, and every failure degrades to no index
// instead of blocking the review.

const { buildIndex, blastRadius, callersOf, signatureContext } = require('./repo-index');
const { isSafeRepoPath, isSensitivePath } = require('./security');

const CODE_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|py|go|rb|php|java|kt|rs|c|h|cpp|cs)$/i;
const SKIP_PATH = /(^|\/)(node_modules|dist|build|vendor|\.git)(\/|$)|\.min\.(js|css)$/i;
const MAX_TREE_FILES = 120;
const MAX_FILE_BYTES = 120000;
const CONCURRENCY = 5;

function pickIndexPaths(tree, changedPaths = []) {
  const changed = new Set(changedPaths);
  const candidates = (tree || [])
    .filter((e) => e && e.type === 'blob' && typeof e.path === 'string')
    .filter((e) => CODE_EXT.test(e.path) && !SKIP_PATH.test(e.path))
    .filter((e) => isSafeRepoPath(e.path) && !isSensitivePath(e.path))
    .filter((e) => !e.size || e.size <= MAX_FILE_BYTES);
  // Changed files first so the index always covers the diff itself, then
  // shallow paths (entry points and shared modules) before deep leaves.
  candidates.sort((a, b) =>
    (changed.has(b.path) - changed.has(a.path)) ||
    (a.path.split('/').length - b.path.split('/').length) ||
    a.path.localeCompare(b.path));
  return candidates.slice(0, MAX_TREE_FILES).map((e) => e.path);
}

async function fetchContents(github, owner, repo, ref, paths) {
  const contents = {};
  let cursor = 0;
  async function worker() {
    while (cursor < paths.length) {
      const path = paths[cursor];
      cursor += 1;
      try {
        const res = await github.rest.repos.getContent({ owner, repo, path, ref });
        const data = res.data;
        if (data && data.type === 'file' && typeof data.content === 'string') {
          contents[path] = Buffer.from(data.content, 'base64').toString('utf8').slice(0, MAX_FILE_BYTES);
        }
      } catch { /* one unreadable file never blocks the index */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length || 1) }, worker));
  return contents;
}

// Returns { stats, blastRadius, callersBySymbol } or null when the index
// cannot be built (missing API surface, empty tree, any hard failure).
async function buildPrIndex({ github, owner, repo, ref, changedPaths = [], symbols = [], core = { info() {} } }) {
  try {
    if (!github?.rest?.git?.getTree || !github?.rest?.repos?.getContent) return null;
    const treeRes = await github.rest.git.getTree({ owner, repo, tree_sha: ref, recursive: 'true' });
    const tree = treeRes.data?.tree || [];
    const paths = pickIndexPaths(tree, changedPaths);
    if (!paths.length) return null;
    const contents = await fetchContents(github, owner, repo, ref, paths);
    if (!Object.keys(contents).length) return null;
    const index = buildIndex(contents);
    const blast = blastRadius(index, changedPaths);
    const callersBySymbol = {};
    for (const symbol of [...new Set(symbols)].slice(0, 12)) {
      const callers = callersOf(index, contents, symbol, { maxCallers: 8 });
      if (callers.length) callersBySymbol[symbol] = callers;
    }
    const result = {
      stats: { ...index.stats, treeTruncated: treeRes.data?.truncated === true },
      blastRadius: blast,
      callersBySymbol,
      signatures: signatureContext(index, symbols),
      arityRisks: index.arityRisks.slice(0, 20),
    };
    core.info(JSON.stringify({ event: 'pr_repo_index', files: index.stats.files,
      symbols: index.stats.symbols, edges: index.stats.edges, blast: blast.length }));
    return result;
  } catch {
    return null;
  }
}

module.exports = { buildPrIndex, pickIndexPaths, fetchContents, MAX_TREE_FILES, MAX_FILE_BYTES };
