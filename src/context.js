'use strict';

// Repo-context for reviews: a diff alone cannot show who calls a changed
// function or what a file imports. This module extracts imports and
// defined symbols from the changed files, then (bounded, best-effort)
// looks up callers via code search and recent history per file. Every
// lookup failure degrades to empty context; context never blocks review.
// All text is redacted and length-capped before it reaches a provider.

const { redactSecrets, safeCommentText, isSafeRepoPath } = require('./security');

const IMPORT_RE = /(?:require\(\s*['"]([^'"]+)['"]\s*\)|from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]|^\s*(?:from|import)\s+([\w.]+)|#include\s*[<"]([^>"]+)[>"]|use\s+([\w:]+)\s*;)/gm;
const SYMBOL_RES = [
  /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g,
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\()/g,
  /\bclass\s+([A-Za-z_$][\w$]*)/g,
  /^\s*def\s+([A-Za-z_]\w*)\s*\(/gm,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/gm,
  /\bexports\.([A-Za-z_$][\w$]*)\s*=/g,
];
const STOP_SYMBOLS = new Set(['constructor', 'main', 'init', 'test', 'run', 'get', 'set', 'toString']);

function patchLines(patch) {
  const added = [];
  const context = [];
  if (typeof patch !== 'string') return { added, context };
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) added.push(line.slice(1));
    else if (line.startsWith(' ')) context.push(line.slice(1));
  }
  return { added, context };
}

function extractImports(text) {
  const out = new Set();
  for (const match of String(text || '').matchAll(IMPORT_RE)) {
    const name = match.slice(1).find(Boolean);
    if (name && name.length <= 120) out.add(name);
    if (out.size >= 20) break;
  }
  return [...out];
}

function extractSymbols(text) {
  const out = new Set();
  for (const re of SYMBOL_RES) {
    for (const match of String(text || '').matchAll(re)) {
      const name = match[1];
      if (name && name.length >= 3 && !STOP_SYMBOLS.has(name)) out.add(name);
      if (out.size >= 20) break;
    }
  }
  return [...out];
}

function fileContext(file) {
  const { added, context } = patchLines(file.patch);
  const all = [...context, ...added].join('\n');
  return {
    path: file.filename,
    imports: extractImports(all),
    symbols: extractSymbols(added.join('\n')),
  };
}

// Local caller search over an in-memory {path: content} map (CLI mode and
// tests). Bounded: at most maxCallers paths per symbol, changed file itself
// excluded, definition lines do not count as callers.
function findLocalCallers(symbol, contents, excludePath, maxCallers = 5) {
  const callers = [];
  const word = new RegExp(`\\b${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`);
  for (const [path, content] of Object.entries(contents || {})) {
    if (path === excludePath || typeof content !== 'string') continue;
    if (!isSafeRepoPath(path)) continue;
    if (word.test(content)) callers.push(path);
    if (callers.length >= maxCallers) break;
  }
  return callers;
}

async function buildRepoContext({ github, owner, repo, files, maxSymbols = 8, maxFiles = 10, core = { info() {} } }) {
  const contexts = (files || []).slice(0, maxFiles)
    .filter((f) => f.filename && isSafeRepoPath(f.filename) && typeof f.patch === 'string')
    .map(fileContext)
    .filter((c) => c.imports.length || c.symbols.length);
  let symbolBudget = maxSymbols;
  for (const ctx of contexts) {
    ctx.callers = {};
    ctx.recentCommits = [];
    if (github?.rest?.search?.code) {
      for (const symbol of ctx.symbols) {
        if (symbolBudget <= 0) break;
        symbolBudget -= 1;
        try {
          const res = await github.rest.search.code({
            q: `repo:${owner}/${repo} ${symbol}`, per_page: 5,
          });
          const paths = (res.data?.items || []).map((i) => i.path)
            .filter((p) => p && p !== ctx.path && isSafeRepoPath(p)).slice(0, 5);
          if (paths.length) ctx.callers[symbol] = paths;
        } catch { /* code search unavailable: context stays partial */ }
      }
    }
    if (github?.rest?.repos?.listCommits) {
      try {
        const res = await github.rest.repos.listCommits({ owner, repo, path: ctx.path, per_page: 3 });
        ctx.recentCommits = (res.data || []).slice(0, 3).map((c) => ({
          sha: String(c.sha || '').slice(0, 7),
          message: safeCommentText(redactSecrets(String(c.commit?.message || '').split('\n')[0]), 120),
        })).filter((c) => c.sha);
      } catch { /* history is optional context */ }
    }
  }
  const usable = contexts.filter((c) => c.imports.length || c.symbols.length);
  if (usable.length) core.info(JSON.stringify({ event: 'repo_context', files: usable.length,
    symbols: usable.reduce((n, c) => n + c.symbols.length, 0) }));
  return usable;
}

module.exports = { extractImports, extractSymbols, fileContext, findLocalCallers, buildRepoContext, patchLines };
