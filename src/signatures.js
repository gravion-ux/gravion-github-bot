'use strict';

// Semantic-lite index: function signatures and call sites extracted from
// source text (never executed). This is the step from name-only symbols
// toward type-aware review: a changed signature can be checked against
// every caller in the repo, and arity mismatches (a classic silent
// breakage when a parameter is added/removed) are reported with exact
// file/line evidence. Extraction is regex-based and bounded; ambiguous
// cases (multiple definitions, method calls, rest parameters) never
// produce a risk claim.

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return',
  'typeof', 'new', 'delete', 'void', 'in', 'of', 'await', 'yield', 'function',
  'class', 'require', 'import', 'super', 'this', 'else', 'do']);

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (const ch of String(text || '')) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; current += ch; continue; }
    if ('([{'.includes(ch)) depth += 1;
    if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function parseParams(paramText, language) {
  const params = [];
  for (const raw of splitTopLevel(paramText)) {
    if (raw === 'self' || raw === 'cls') continue;
    if (raw.startsWith('{') || raw.startsWith('[')) {
      params.push({ name: 'options', type: null,
        optional: /=\s*\{\}\s*$/.test(raw) || /=/.test(raw.slice(raw.lastIndexOf('}') + 1)),
        rest: false });
      continue;
    }
    const rest = raw.startsWith('...') || raw.startsWith('*');
    const optional = /=/.test(raw) || /\?\s*:/.test(raw) || /\?\s*$/.test(raw);
    let name = raw.replace(/^\.\.\./, '').replace(/^\*\*?/, '');
    let type = null;
    const typed = name.match(/^([A-Za-z_$][\w$]*)\s*\??\s*:\s*([^=]+?)\s*(?:=.*)?$/);
    if (typed) { name = typed[1]; type = typed[2].trim().slice(0, 60); }
    else {
      name = name.split('=')[0].trim();
      // Go/Java style "name Type" or "Type name": keep the identifier that
      // is not a known primitive when there are exactly two words.
      const words = name.split(/\s+/).filter(Boolean);
      if (words.length === 2) {
        const primitives = /^(string|int|int64|bool|float64|byte|error|void|boolean|number|any|object)$/i;
        if (primitives.test(words[1])) { type = words[1]; name = words[0]; }
        else if (primitives.test(words[0]) || /^[A-Z]/.test(words[0])) { type = words[0]; name = words[1]; }
      }
    }
    name = name.replace(/[^\w$]/g, '');
    if (!name) continue;
    params.push({ name, type, optional, rest });
  }
  const required = params.filter((p) => !p.optional && !p.rest).length;
  const hasRest = params.some((p) => p.rest);
  return { params, required, max: hasRest ? Infinity : params.length, hasRest,
    language: language || null };
}

const DEF_RES = [
  { kind: 'function', language: 'js',
    re: /\b(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g },
  { kind: 'arrow', language: 'js',
    re: /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(async\s*)?\(/g },
  { kind: 'method', language: 'js',
    re: /^\s*(async\s+)?([A-Za-z_$][\w$]*)\s*\(/gm },
  { kind: 'function', language: 'py',
    re: /^\s*(async\s+)?def\s+([A-Za-z_]\w*)\s*\(/gm },
  { kind: 'function', language: 'go',
    re: /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/g },
];

// Balanced-paren slice starting at the '(' at openIndex. Returns
// { text, end } or null when unbalanced within the cap.
function balancedSlice(source, openIndex, cap = 4000) {
  let depth = 0; let quote = null;
  for (let i = openIndex; i < source.length && i < openIndex + cap; i += 1) {
    const ch = source[i];
    if (quote) { if (ch === quote && source[i - 1] !== '\\') quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return { text: source.slice(openIndex + 1, i), end: i };
    }
  }
  return null;
}

function extractSignatures(text, { maxSignatures = 100 } = {}) {
  const source = String(text || '').slice(0, 200000);
  const lineOf = (index) => source.slice(0, index).split('\n').length;
  const out = [];
  const seen = new Set();
  for (const { kind, language, re } of DEF_RES) {
    for (const match of source.matchAll(re)) {
      let name; let isAsync = false;
      if (language === 'go') { [, name] = match; }
      else if (kind === 'arrow') { [, name, isAsync] = match; isAsync = Boolean(isAsync); }
      else { [, isAsync, name] = match; isAsync = Boolean(isAsync); }
      if (!name || name.length < 2 || KEYWORDS.has(name)) continue;
      const open = match.index + match[0].length - 1;
      const slice = balancedSlice(source, open);
      if (!slice) continue;
      // Method candidates must actually open a body after the params;
      // a plain call at line start ends with ';' or an operator instead.
      const after = source.slice(slice.end + 1, slice.end + 80);
      if (kind === 'method' && !/^\s*(?::\s*[^{]+)?\{/.test(after)) continue;
      if (kind === 'arrow' && !/^\s*(?::\s*[^=]+)?=>/.test(after)) continue;
      const returnMatch = after.match(/^\s*(?:->|:)\s*([A-Za-z_$][\w$<>,\[\]| ]*?)\s*(?:\{|=>|:)/);
      const returnType = returnMatch ? returnMatch[1].trim().slice(0, 60) : null;
      const line = lineOf(match.index);
      const key = `${name}@${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const parsed = parseParams(slice.text, language);
      out.push({ name, kind, language, async: isAsync, line,
        params: parsed.params, required: parsed.required,
        max: parsed.max === Infinity ? null : parsed.max,
        hasRest: parsed.hasRest, returnType,
        signature: `${name}(${parsed.params.map((param) =>
          `${param.rest ? '...' : ''}${param.name}${param.type ? `: ${param.type}` : ''}${param.optional ? '?' : ''}`).join(', ')})` +
          `${returnType ? ` -> ${returnType}` : ''}` });
      if (out.length >= maxSignatures) return out;
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

function countArgs(argText) {
  const trimmed = String(argText || '').trim();
  if (!trimmed) return 0;
  return splitTopLevel(trimmed).length;
}

// Call sites: plain name(...) calls only. Method calls (obj.name(...))
// are recorded with receiver set and never used for arity claims, since
// the receiver's class is unknown without a type checker.
function extractCalls(text, { maxCalls = 500 } = {}) {
  const source = String(text || '').slice(0, 200000);
  const out = [];
  // Triple-quoted regions (Python docstrings) are prose.
  const docRanges = [];
  for (const m of source.matchAll(/"""[\s\S]*?"""|'''[\s\S]*?'''/g)) {
    docRanges.push([m.index, m.index + m[0].length]);
  }
  const re = /(?:([A-Za-z_$][\w$]*)\s*\.\s*)?([A-Za-z_$][\w$]*)\s*\(/g;
  for (const match of source.matchAll(re)) {
    const [, receiver, name] = match;
    if (!name || KEYWORDS.has(name)) continue;
    const lineStart = source.lastIndexOf('\n', match.index - 1) + 1;
    const linePrefix = source.slice(lineStart, match.index);
    // Calls mentioned in comments/docstrings are prose, not call sites.
    if (/^\s*(\/\/|#|\*|\/\*)/.test(linePrefix)) continue;
    if (docRanges.some(([a, b]) => match.index >= a && match.index < b)) continue;
    const before = source.slice(Math.max(0, match.index - 12), match.index);
    if (/\b(function|def|func|class)\s*$/.test(before)) continue;
    // A dot immediately before the name (Path(x).resolve(), obj?.run())
    // means a method call even when the receiver is not a plain name.
    const dotted = !receiver && /\.\s*$/.test(source.slice(0, match.index));
    // Balanced-paren scan for the argument list, quote aware, so nested
    // calls/objects do not corrupt the argument count.
    let depth = 0; let quote = null; let end = -1;
    const open = match.index + match[0].length - 1;
    for (let i = open; i < source.length && i < open + 4000; i += 1) {
      const ch = source[i];
      if (quote) { if (ch === quote && source[i - 1] !== '\\') quote = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '(') depth += 1;
      else if (ch === ')') { depth -= 1; if (depth === 0) { end = i; break; } }
    }
    if (end === -1) continue;
    const argText = source.slice(open + 1, end);
    out.push({ name, receiver: receiver || (dotted ? '.' : null),
      argCount: /(^|,)\s*(\.\.\.|\*)/.test(argText) ? null : countArgs(argText),
      argTypes: splitTopLevel(argText).map(literalType),
      line: source.slice(0, match.index).split('\n').length });
    if (out.length >= maxCalls) break;
  }
  return out;
}

// Arity risks: plain calls whose argument count cannot satisfy the single
// known definition of that symbol. Multiple definitions = ambiguous, no
// claim. Rest parameters accept any count at or above required.
function arityRisks(definitions, callsByPath, { maxRisks = 20, importsOf = null } = {}) {
  const risks = [];
  for (const [path, calls] of Object.entries(callsByPath || {})) {
    for (const call of calls || []) {
      if (call.receiver || call.argCount === null) continue;
      const defs = definitions.get(call.name) || [];
      if (defs.length !== 1) continue;
      const def = defs[0];
      if (def.path === path && def.line === call.line) continue;
      // Precision gate: only claim when the caller actually imports the
      // defining file (or is the same file). A same-named builtin/method
      // elsewhere in a big repo is not evidence of a broken call.
      if (importsOf && def.path !== path &&
          !(importsOf.get(path) || []).includes(def.path)) continue;
      const tooFew = call.argCount < def.required;
      const tooMany = !def.hasRest && def.max !== null && call.argCount > def.max;
      if (!tooFew && !tooMany) continue;
      risks.push({ symbol: call.name, path, line: call.line,
        argCount: call.argCount, required: def.required, max: def.max,
        definedIn: def.path, definedLine: def.line, signature: def.signature,
        reason: tooFew
          ? `called with ${call.argCount} argument(s) but ${def.signature} requires ${def.required}`
          : `called with ${call.argCount} argument(s) but ${def.signature} accepts at most ${def.max}` });
      if (risks.length >= maxRisks) return risks;
    }
  }
  return risks;
}

// Literal argument type: only unambiguous primitives. Anything else
// (identifier, expression, template with interpolation) is null and can
// never produce a type claim.
function literalType(arg) {
  const t = String(arg || '').trim();
  if (/^'(?:[^'\\]|\\.)*'$/.test(t) || /^"(?:[^"\\]|\\.)*"$/.test(t)) return 'string';
  if (/^`[^`$]*`$/.test(t)) return 'string';
  if (/^-?\d[\d_]*(\.\d+)?$/.test(t)) return 'number';
  if (/^(true|false)$/.test(t)) return 'boolean';
  if (/^null$/.test(t)) return 'null';
  if (/^\[/.test(t)) return 'array';
  if (/^\{/.test(t)) return 'object';
  return null;
}
const TYPE_ALIASES = { string: 'string', str: 'string', number: 'number', int: 'number',
  integer: 'number', float: 'number', double: 'number', boolean: 'boolean', bool: 'boolean' };
// Type risks: a literal argument whose primitive type contradicts the
// declared parameter type of the single known definition. Same precision
// gates as arity: plain calls only, caller imports the defining file,
// union/any/unknown types never claim.
function typeRisks(definitions, callsByPath, { maxRisks = 20, importsOf = null } = {}) {
  const risks = [];
  for (const [path, calls] of Object.entries(callsByPath || {})) {
    for (const call of calls || []) {
      if (call.receiver || call.argCount === null || !call.argTypes) continue;
      const defs = definitions.get(call.name) || [];
      if (defs.length !== 1) continue;
      const def = defs[0];
      if (def.path === path && def.line === call.line) continue;
      if (importsOf && def.path !== path &&
          !(importsOf.get(path) || []).includes(def.path)) continue;
      (def.params || []).forEach((param, i) => {
        const declared = TYPE_ALIASES[String(param.type || '').toLowerCase()];
        const actual = call.argTypes[i];
        if (!declared || !actual || actual === 'null' || declared === actual) return;
        if (risks.length >= maxRisks) return;
        risks.push({ symbol: call.name, path, line: call.line, param: param.name,
          declaredType: declared, actualType: actual,
          definedIn: def.path, definedLine: def.line, signature: def.signature,
          reason: `argument ${i + 1} (${param.name}) is a ${actual} literal but ${def.signature} declares ${declared}` });
      });
      if (risks.length >= maxRisks) return risks;
    }
  }
  return risks;
}

module.exports = { extractSignatures, extractCalls, arityRisks, parseParams, splitTopLevel, countArgs,
  literalType, typeRisks };
