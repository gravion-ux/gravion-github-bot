'use strict';

// Bounded repo index: symbols, import graph and callers over an in-memory
// {path: content} map. This is the step from per-file context toward a
// full repo index — it answers "what else breaks if this file changes"
// (transitive dependents / blast radius) without executing any code and
// without unbounded work: file, symbol and edge budgets are hard caps.

const { extractImports, extractSymbols } = require('./context');
const { isSafeRepoPath } = require('./security');

const MAX_FILES = 1000;
const MAX_SYMBOLS_PER_FILE = 50;
const MAX_EDGES = 20000;

function resolveImport(fromPath, spec, knownPaths) {
  if (!spec.startsWith('.')) return null;
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
  const parts = (dir ? `${dir}/${spec}` : spec).split('/');
  const out = [];
  for (const part of parts) {
    if (part === '.' || part === '') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  const base = out.join('/');
  for (const candidate of [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.ts`, `${base}.py`, `${base}/index.js`, `${base}/index.ts`]) {
    if (knownPaths.has(candidate)) return candidate;
  }
  return null;
}

function buildIndex(contents, { maxFiles = MAX_FILES } = {}) {
  const paths = Object.keys(contents || {})
    .filter((p) => isSafeRepoPath(p) && typeof contents[p] === 'string')
    .slice(0, maxFiles);
  const known = new Set(paths);
  const symbols = new Map(); // symbol -> [defining paths]
  const importsOf = new Map(); // path -> [resolved imported paths]
  const dependents = new Map(); // path -> Set of paths importing it
  let edges = 0;
  for (const path of paths) {
    const text = contents[path].slice(0, 200000);
    for (const symbol of extractSymbols(text).slice(0, MAX_SYMBOLS_PER_FILE)) {
      if (!symbols.has(symbol)) symbols.set(symbol, []);
      if (symbols.get(symbol).length < 10) symbols.get(symbol).push(path);
    }
    const resolved = [];
    for (const spec of extractImports(text)) {
      const target = resolveImport(path, spec, known);
      if (target && target !== path && edges < MAX_EDGES) {
        resolved.push(target);
        edges += 1;
        if (!dependents.has(target)) dependents.set(target, new Set());
        dependents.get(target).add(path);
      }
    }
    importsOf.set(path, [...new Set(resolved)]);
  }
  return { paths, symbols, importsOf, dependents, edges,
    stats: { files: paths.length, symbols: symbols.size, edges } };
}

// Transitive dependents of the changed files, bounded by depth and count.
// Returns [{path, depth}] sorted by depth then path; changed files excluded.
function blastRadius(index, changedPaths, { maxDepth = 3, maxResults = 50 } = {}) {
  const seen = new Set(changedPaths || []);
  const out = [];
  let frontier = [...(changedPaths || [])];
  for (let depth = 1; depth <= maxDepth && frontier.length; depth += 1) {
    const next = [];
    for (const path of frontier) {
      for (const dep of index.dependents.get(path) || []) {
        if (seen.has(dep)) continue;
        seen.add(dep);
        out.push({ path: dep, depth });
        next.push(dep);
        if (out.length >= maxResults) return out.sort(byDepthPath);
      }
    }
    frontier = next;
  }
  return out.sort(byDepthPath);
}

function byDepthPath(a, b) { return a.depth - b.depth || a.path.localeCompare(b.path); }

function callersOf(index, contents, symbol, { maxCallers = 10 } = {}) {
  const defining = new Set(index.symbols.get(symbol) || []);
  const word = new RegExp(`\\b${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`);
  const callers = [];
  for (const path of index.paths) {
    if (defining.has(path)) continue;
    if (word.test(String(contents[path] || '').slice(0, 200000))) callers.push(path);
    if (callers.length >= maxCallers) break;
  }
  return callers;
}

module.exports = { buildIndex, blastRadius, callersOf, resolveImport, MAX_FILES };
