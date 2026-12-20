'use strict';

// Bounded repo index: symbols, import graph and callers over an in-memory
// {path: content} map. This is the step from per-file context toward a
// full repo index — it answers "what else breaks if this file changes"
// (transitive dependents / blast radius) without executing any code and
// without unbounded work: file, symbol and edge budgets are hard caps.

const { extractImports, extractSymbols } = require('./context');
const { isSafeRepoPath } = require('./security');
const { extractSignatures, extractCalls, arityRisks, typeRisks } = require('./signatures');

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
  const definitions = new Map(); // symbol -> [{path, line, signature, required, max, hasRest}]
  const callsByPath = {}; // path -> [{name, receiver, argCount, line}]
  const callEdges = new Map(); // callee symbol -> Set of caller paths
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
    for (const sig of extractSignatures(text)) {
      if (!definitions.has(sig.name)) definitions.set(sig.name, []);
      if (definitions.get(sig.name).length < 10) {
        definitions.get(sig.name).push({ path, line: sig.line, kind: sig.kind,
          signature: sig.signature, required: sig.required, max: sig.max,
          hasRest: sig.hasRest, returnType: sig.returnType, async: sig.async,
          params: sig.params });
      }
    }
    const calls = extractCalls(text);
    callsByPath[path] = calls;
    for (const call of calls) {
      if (call.receiver) continue; // method calls are not plain-symbol callers
      if (!callEdges.has(call.name)) callEdges.set(call.name, new Set());
      if (callEdges.get(call.name).size < 50) callEdges.get(call.name).add(path);
    }
  }
  const risks = arityRisks(definitions, callsByPath, { importsOf });
  const tRisks = typeRisks(definitions, callsByPath, { importsOf });
  return { paths, symbols, importsOf, dependents, edges, definitions,
    callsByPath, callEdges, arityRisks: risks, typeRisks: tRisks,
    stats: { files: paths.length, symbols: symbols.size, edges,
      definitions: [...definitions.values()].reduce((n, d) => n + d.length, 0),
      callEdges: [...callEdges.values()].reduce((n, c) => n + c.size, 0),
      arityRisks: risks.length, typeRisks: tRisks.length } };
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

// Signature view for changed symbols: definition + caller paths + arity
// risks touching those symbols. Bounded and evidence-shaped for prompts
// and CLI output.
function signatureContext(index, symbols, { maxSymbols = 12 } = {}) {
  const out = [];
  for (const symbol of [...new Set(symbols || [])].slice(0, maxSymbols)) {
    const defs = index.definitions?.get(symbol) || [];
    if (!defs.length) continue;
    out.push({ symbol,
      definitions: defs.slice(0, 3).map((d) => ({ path: d.path, line: d.line,
        signature: d.signature, returnType: d.returnType })),
      callers: [...(index.callEdges?.get(symbol) || [])]
        .filter((caller) => defs.some((d) => d.path === caller ||
          (index.importsOf?.get(caller) || []).includes(d.path)))
        .slice(0, 8),
      arityRisks: (index.arityRisks || []).filter((r) => r.symbol === symbol),
      typeRisks: (index.typeRisks || []).filter((r) => r.symbol === symbol) });
  }
  return out;
}

module.exports = { buildIndex, blastRadius, callersOf, resolveImport, signatureContext, MAX_FILES };
