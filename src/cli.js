'use strict';

// Local review CLI: review a unified diff on your own machine, no GitHub,
// no account, no network. Deterministic scan + change risk + repo context
// (imports, defined symbols, local callers) + one-click fix suggestions
// printed as replacement lines. Contributor code is read as text only.

const fs = require('node:fs');
const path = require('node:path');
const { scanFiles } = require('./scan');
const { assessRisk, buildDiffContext, sortFindings, severityCounts, overflowSummary } = require('./review');
const { fileContext, findLocalCallers } = require('./context');
const { suggestFix } = require('./fixes');
const { isSafeRepoPath } = require('./security');
const { buildIndex, blastRadius, signatureContext } = require('./repo-index');
const { compileCustomRules, applyCustomRules } = require('./custom-rules');
const { extractSignatures } = require('./signatures');
const { mergeConfig, validateConfig, DEFAULT_CONFIG } = require('./config');

const VERSION = require('../package.json').version;
const SEVERITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', '__pycache__']);
const CODE_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|py|go|rb|php|java|kt|rs|c|h|cpp|cs|swift|sh)$/i;

function parseUnifiedDiff(text) {
  const files = [];
  let current = null;
  for (const line of String(text || '').split('\n')) {
    const git = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (git) {
      current = { filename: git[2], patch: '', status: 'modified' };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith('+++ b/')) current.filename = line.slice(6).trim();
    else if (line.startsWith('deleted file')) current.status = 'removed';
    else if (line.startsWith('new file')) current.status = 'added';
    else if (/^(@@|\+|-| )/.test(line) && !line.startsWith('---')) current.patch += `${line}\n`;
  }
  return files.filter((f) => f.filename && f.filename !== '/dev/null' && isSafeRepoPath(f.filename));
}

function readLocalContents(root, maxFiles = 400, maxBytes = 200000) {
  const contents = {};
  const walk = (dir, depth) => {
    if (depth > 6 || Object.keys(contents).length >= maxFiles) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (Object.keys(contents).length >= maxFiles) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) walk(full, depth + 1);
      } else if (entry.isFile() && CODE_EXT.test(entry.name)) {
        try {
          const stat = fs.statSync(full);
          if (stat.size > maxBytes) continue;
          contents[path.relative(root, full)] = fs.readFileSync(full, 'utf8');
        } catch { /* unreadable file: skip */ }
      }
    }
  };
  walk(root, 0);
  return contents;
}

function reviewDiff(diffText, { root = process.cwd(), contents = null, config = null, maxFindings = null } = {}) {
  const files = parseUnifiedDiff(diffText);
  const additions = files.reduce((n, f) => n + (f.patch.match(/^\+[^+]/gm) || []).length, 0);
  const deletions = files.reduce((n, f) => n + (f.patch.match(/^-[^-]/gm) || []).length, 0);
  const risk = assessRisk(files, additions, deletions);
  const cfg = config || loadLocalConfig(root);
  const cap = Number.isInteger(maxFindings) && maxFindings > 0 ? maxFindings
    : (cfg.limits.maxScanFindings || 50);
  const scan = scanFiles(files, { maxFindings: cap });
  const { addedTexts, coverage, skipped } = buildDiffContext(files, cfg.limits.maxDiffChars || 100000);
  const local = contents || readLocalContents(root);
  let customFindings = [];
  if (cfg.features.customRules !== false && cfg.review.customRules?.length) {
    const { rules } = compileCustomRules(cfg.review.customRules);
    customFindings = applyCustomRules(files, rules, { maxFindings: cap }).findings;
  }
  const merged = sortFindings([...scan.findings, ...customFindings]);
  const totalFindings = scan.totalFindings + customFindings.length;
  const findings = merged.slice(0, cap).map((f) => {
    const lineText = addedTexts.get(f.path)?.get(f.line) || '';
    const fix = suggestFix(lineText, f.rule);
    return { ...f, ...(fix ? { suggestedFix: fix.replacement } : {}) };
  });
  const context = files.filter((f) => f.status !== 'removed').map((f) => {
    const ctx = fileContext(f);
    const callers = {};
    for (const symbol of ctx.symbols) {
      const found = findLocalCallers(symbol, local, ctx.path);
      if (found.length) callers[symbol] = found;
    }
    return { ...ctx, callers };
  }).filter((c) => c.imports.length || c.symbols.length);
  const index = buildIndex(local);
  const blast = blastRadius(index, files.map((f) => f.filename));
  return { version: VERSION, files: files.length, additions, deletions, risk, coverage,
    scanScore: scan.score, findings, totalFindings,
    overflowCount: Math.max(0, totalFindings - findings.length),
    overflowBySeverity: severityCounts(merged.slice(cap)),
    skipped, context,
    index: index.stats, blastRadius: blast,
    signatures: (() => {
      const fromIndex = signatureContext(index, context.flatMap((c) => c.symbols || []));
      const known = new Set(fromIndex.map((e) => e.symbol));
      // Changed file may not be in the local tree yet (diff-only review):
      // signatures from the added lines themselves still count.
      for (const file of files) {
        const added = (file.patch || '').split('\n')
          .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
          .map((l) => l.slice(1)).join('\n');
        for (const sig of extractSignatures(added)) {
          if (known.has(sig.name)) continue;
          known.add(sig.name);
          fromIndex.push({ symbol: sig.name,
            definitions: [{ path: file.filename, line: sig.line,
              signature: sig.signature, returnType: sig.returnType }],
            callers: [...(index.callEdges?.get(sig.name) || [])].slice(0, 8),
            arityRisks: [] });
        }
      }
      return fromIndex.slice(0, 12);
    })(),
    arityRisks: index.arityRisks.slice(0, 20),
    typeRisks: (index.typeRisks || []).slice(0, 20) };
}

function renderSarif(result) {
  const rules = [...new Map(result.findings.map((f) => [f.rule || 'finding', f])).entries()]
    .map(([id, f]) => ({ id, name: id, shortDescription: { text: f.title },
      fullDescription: { text: f.advice || f.title },
      defaultConfiguration: { level: f.severity === 'critical' || f.severity === 'high' ? 'error'
        : f.severity === 'medium' ? 'warning' : 'note' } }));
  return JSON.stringify({ version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [{ tool: { driver: { name: 'Gravion Bot', version: result.version,
        informationUri: 'https://github.com/gravion-ux/gravionbot', rules } },
      results: result.findings.map((f) => ({ ruleId: f.rule || 'finding',
        level: f.severity === 'critical' || f.severity === 'high' ? 'error'
          : f.severity === 'medium' ? 'warning' : 'note',
        message: { text: `${f.title}. ${f.advice || ''}`.trim() },
        locations: [{ physicalLocation: { artifactLocation: { uri: f.path },
          region: { startLine: f.line } } }] })) }] }, null, 2);
}

function loadLocalConfig(root) {
  try {
    return mergeConfig(JSON.parse(fs.readFileSync(path.join(root, '.gravion.json'), 'utf8')));
  } catch { return mergeConfig(); }
}

function renderText(result) {
  const lines = [
    `Gravion local review v${result.version}`,
    `Files: ${result.files} (+${result.additions}/-${result.deletions}) · risk ${result.risk.level.toUpperCase()} (${result.risk.score}/100) · scan score ${result.scanScore}/100`,
  ];
  if (result.risk.reasons.length) lines.push(`Risk signals: ${result.risk.reasons.join('; ')}`);
  if (result.findings.length) {
    const counts = severityCounts(result.findings);
    lines.push(`Findings: ${result.findings.length} shown` +
      (result.totalFindings > result.findings.length ? ` of ${result.totalFindings}` : '') +
      ' — ' + ['critical','high','medium','low'].filter((k) => counts[k])
        .map((k) => `${counts[k]} ${k}`).join(', '));
  }
  if (!result.findings.length) lines.push('', 'No risky patterns found on added lines.');
  for (const f of result.findings) {
    lines.push('', `${f.severity.toUpperCase()} ${f.path}:${f.line} — ${f.title}`, `  ${f.advice}`);
    if (f.suggestedFix) lines.push(`  Suggested fix: ${f.suggestedFix.trim()}`);
  }
  for (const ctx of result.context) {
    const callerText = Object.entries(ctx.callers)
      .map(([symbol, paths]) => `${symbol}() called from ${paths.join(', ')}`).join('; ');
    if (ctx.imports.length || callerText) {
      lines.push('', `Context ${ctx.path}: imports [${ctx.imports.join(', ')}]${callerText ? ` · ${callerText}` : ''}`);
    }
  }
  const overflow = overflowSummary('Local review', result.findings.length,
    result.totalFindings ?? result.findings.length, result.overflowBySeverity);
  if (overflow) lines.push('', overflow.replace(/\*\*/g, ''));
  if (result.skipped?.length) {
    lines.push('', `Skipped files (${result.skipped.length}): ` +
      result.skipped.slice(0, 20).map((x) => `${x.path} (${x.reason})`).join(', ') +
      (result.skipped.length > 20 ? `, …and ${result.skipped.length - 20} more` : ''));
  }
  for (const entry of result.signatures || []) {
    lines.push('', `Signature ${entry.definitions[0]?.signature || entry.symbol}` +
      ` defined in ${entry.definitions[0]?.path}:${entry.definitions[0]?.line}` +
      (entry.callers.length ? ` · callers: ${entry.callers.join(', ')}` : ''));
  }
  for (const risk of result.typeRisks || []) {
    lines.push('', `Type risk ${risk.path}:${risk.line} — ${risk.reason} ` +
      `(defined in ${risk.definedIn}:${risk.definedLine})`);
  }
  for (const risk of result.arityRisks || []) {
    lines.push('', `Arity risk ${risk.path}:${risk.line} — ${risk.reason} ` +
      `(defined in ${risk.definedIn}:${risk.definedLine})`);
  }
  if (result.blastRadius?.length) {
    lines.push('', `Blast radius: ${result.blastRadius.length} dependent file(s) may be affected: ` +
      result.blastRadius.slice(0, 10).map((b) => `${b.path} (depth ${b.depth})`).join(', '));
  }
  lines.push('', 'Local deterministic review only. It does not approve or block anything; verify findings yourself.');
  return lines.join('\n');
}

function initConfig(root = process.cwd(), { force = false } = {}) {
  const target = path.join(root, '.gravion.json');
  if (fs.existsSync(target) && !force) {
    return { ok: false, path: target, message: '.gravion.json already exists; use --force to overwrite.' };
  }
  const template = { version: 1,
    features: { ...DEFAULT_CONFIG.features },
    limits: { ...DEFAULT_CONFIG.limits },
    review: { minimumConfidence: 0.78, verifyFindings: true,
      includeLowSeverity: false, profile: 'balanced', customRules: [] },
    dryRun: false };
  fs.writeFileSync(target, `${JSON.stringify(template, null, 2)}\n`);
  return { ok: true, path: target, message: `Wrote ${target}. Toggle features there; run 'gravion doctor' to verify setup.` };
}

function doctor(root = process.cwd()) {
  const checks = [];
  const configPath = path.join(root, '.gravion.json');
  if (!fs.existsSync(configPath)) {
    checks.push({ name: 'config', status: 'warn', detail: 'no .gravion.json — defaults will be used; run gravion init' });
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const verdict = validateConfig(parsed);
      checks.push({ name: 'config', status: verdict.ok ? 'ok' : 'error',
        detail: verdict.ok ? '.gravion.json valid' : verdict.errors.join('; ') });
      for (const warning of verdict.warnings) checks.push({ name: 'config', status: 'warn', detail: warning });
    } catch (error) {
      checks.push({ name: 'config', status: 'error', detail: `.gravion.json is not valid JSON: ${String(error.message).slice(0, 120)}` });
    }
  }
  const workflowDir = path.join(root, '.github', 'workflows');
  let workflowFound = false;
  try {
    for (const name of fs.readdirSync(workflowDir)) {
      if (/\.ya?ml$/.test(name) &&
          /gravionbot/i.test(fs.readFileSync(path.join(workflowDir, name), 'utf8'))) workflowFound = true;
    }
  } catch { /* no workflows dir */ }
  checks.push({ name: 'workflow', status: workflowFound ? 'ok' : 'warn',
    detail: workflowFound ? 'caller workflow references gravionbot'
      : 'no workflow referencing gravionbot found under .github/workflows' });
  const codeowners = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS']
    .some((rel) => fs.existsSync(path.join(root, rel)));
  checks.push({ name: 'codeowners', status: codeowners ? 'ok' : 'warn',
    detail: codeowners ? 'CODEOWNERS present (reviewer suggestions can work)'
      : 'no CODEOWNERS file — reviewer suggestions will stay empty' });
  checks.push({ name: 'node', status: Number(process.versions.node.split('.')[0]) >= 20 ? 'ok' : 'error',
    detail: `node ${process.versions.node} (needs >= 20)` });
  return { ok: checks.every((c) => c.status !== 'error'), checks };
}

const HELP = `Gravion Bot CLI v${VERSION} — local diff review, no GitHub or network needed.

Usage:
  gravion review [--diff <file>] [--format text|json|sarif] [--fail-on low|medium|high|critical] [--max-findings <n>]
  gravion scan   (alias for review)
  gravion init [--force]   write a starter .gravion.json
  gravion doctor           check config, workflow, CODEOWNERS and node version
  gravion version

Without --diff, the unified diff is read from stdin, e.g.:
  git diff | gravion review
  git diff main...HEAD | gravion review --fail-on high

Exit code is 1 when a finding at or above --fail-on exists (default: high).`;

function parseArgs(argv) {
  const args = { command: argv[0] || 'help', format: 'text', failOn: 'high', diff: null, maxFindings: null };
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === '--diff') args.diff = argv[++i];
    else if (argv[i] === '--format') args.format = argv[++i];
    else if (argv[i] === '--fail-on') args.failOn = argv[++i];
    else if (argv[i] === '--max-findings') args.maxFindings = Number(argv[++i]);
    else if (argv[i] === '--force') args.force = true;
    else if (argv[i] === '--help' || argv[i] === '-h') args.command = 'help';
  }
  return args;
}

function main(argv = process.argv.slice(2), io = {}) {
  const args = parseArgs(argv);
  const out = io.stdout || ((text) => process.stdout.write(`${text}\n`));
  if (args.command === 'version' || args.command === '--version') { out(VERSION); return 0; }
  if (args.command === 'init') {
    const result = initConfig(io.root || process.cwd(), { force: args.force === true });
    out(result.message);
    return result.ok ? 0 : 1;
  }
  if (args.command === 'doctor') {
    const result = doctor(io.root || process.cwd());
    for (const check of result.checks) {
      out(`${check.status === 'ok' ? 'OK  ' : check.status === 'warn' ? 'WARN' : 'FAIL'} ${check.name}: ${check.detail}`);
    }
    out(result.ok ? 'Doctor: setup usable.' : 'Doctor: fix the FAIL lines above.');
    return result.ok ? 0 : 1;
  }
  if (!['review', 'scan'].includes(args.command)) { out(HELP); return args.command === 'help' ? 0 : 2; }
  if (!SEVERITY_RANK[args.failOn]) { out(`Unknown --fail-on value: ${args.failOn}`); return 2; }
  const diffText = args.diff ? fs.readFileSync(args.diff, 'utf8') : fs.readFileSync(0, 'utf8');
  const result = reviewDiff(diffText, { root: io.root || process.cwd(), maxFindings: args.maxFindings });
  out(args.format === 'json' ? JSON.stringify(result, null, 2)
    : args.format === 'sarif' ? renderSarif(result) : renderText(result));
  const threshold = SEVERITY_RANK[args.failOn];
  return result.findings.some((f) => SEVERITY_RANK[f.severity] >= threshold) ? 1 : 0;
}

module.exports = { parseUnifiedDiff, readLocalContents, reviewDiff, renderText, renderSarif, parseArgs, main, HELP, loadLocalConfig, initConfig, doctor };
