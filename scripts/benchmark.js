'use strict';
// Reproducible local benchmark: deterministic scan + local classifier on a
// labelled fixture set. No network, no provider. Prints JSON metrics.
const { scanFiles } = require('../src/scan');
const local = require('../src/gravion-local');

const CASES = [
  // [code, expectedRuleOrNull]
  ['eval(userInput)', 'dynamic-code-eval'],
  ['exec("ls " + dir)', 'shell-command-concat'],
  ['db.query("SELECT * FROM t WHERE id=" + id)', 'sql-string-building'],
  ['el.innerHTML = comment;', 'xss-sink'],
  ['const o = { rejectUnauthorized: false };', 'tls-verification-disabled'],
  ['createHash("md5").update(x)', 'weak-crypto'],
  ['const token = Math.random().toString();', 'insecure-randomness'],
  ["res.set('Access-Control-Allow-Origin', '*')", 'wildcard-cors'],
  ['const api_key = "abcdefgh12345678";', 'secret-like-assignment'],
  ['fetch(req.query.url)', 'ssrf-user-url'],
  ['fs.readFile(req.params.name, cb)', 'path-traversal-user-input'],
  ['data = pickle.loads(blob)', 'insecure-deserialization'],
  ['const claims = jwt.decode(token);', 'jwt-verification-skipped'],
  ['res.redirect(req.query.next)', 'open-redirect-user-input'],
  ['parser = etree.XMLParser()', 'xxe-parser'],
  ['if (token === req.headers.token) ok();', 'timing-unsafe-secret-compare'],
  ['Object.assign(config, req.body)', 'prototype-pollution-merge'],
  ['const opts = { debug: true };', 'debug-mode-enabled'],
  ['const total = price * quantity;', null],
  ['const safe = crypto.timingSafeEqual(a, b);', null],
  ['res.redirect("/dashboard")', null],
  ['const claims = jwt.verify(token, key);', null],
  ['return items.filter(Boolean);', null],
  ['const name = user.name.trim();', null],
  ['await save(record);', null],
  ['if (count > 0) render();', null],
  ['vm.runInNewContext(code)', 'vm-code-execution'],
  ['spawn(cmd, args, { shell: true })', 'shell-true-spawn'],
  ['os.system("ls " + name)', 'os-system-call'],
  ['cur.execute(f"SELECT * FROM t WHERE id={uid}")', 'sql-fstring'],
  ['const c = crypto.createCipher("aes192", key);', 'deprecated-cipher'],
  ['res.cookie("session", id, { httpOnly: false })', 'insecure-cookie-flags'],
  ['fs.writeFile(req.body.path, data, cb)', 'fs-write-user-path'],
  ['const re = /(a+)+$/;', 'redos-nested-quantifier'],
  ['const api_key = "your-api-key-here-1234";', null],
  ['el.innerHTML = DOMPurify.sanitize(html);', null],
  ['db.query("SELECT * FROM t WHERE id = ?", [id])', null],
  ['const data = JSON.parse(payload);', null],
  ['const debug = process.env.DEBUG === "1";', null],
  ['spawn("git", ["status"], { shell: false })', null],
  ['cur.execute("SELECT * FROM t WHERE id=%s", (uid,))', null],
  ['res.cookie("session", id, { httpOnly: true, secure: true })', null],
  ['eval(userInput); // gravion-ignore:dynamic-code-eval', null],
  ['const token = crypto.randomUUID();', null],
  ['await fetch("https://api.example.com/v1")', null],
  ['fs.readFile(path.join(base, "fixed.txt"), cb)', null],
  ['const hash = createHash("sha256").update(x);', null],
  ['if (crypto.timingSafeEqual(a, b)) ok();', null],
  ['Object.assign(config, defaults)', null],
  ['const opts = { verify: true };', null],
  ['body: `Dependency update: x ${y}`', null],
  ['pattern: /\\b(pickle\\.loads?)\\b/,', null],
];
function patch(code) { return `@@ -1 +1 @@\n+${code}`; }
let tp = 0, fp = 0, fn = 0, tn = 0;
const started = process.hrtime.bigint();
for (let round = 0; round < 200; round += 1) {
  for (const [code, expected] of CASES) {
    const r = scanFiles([{ filename: 'src/a.js', patch: patch(code) }]);
    const hit = expected ? r.findings.some((f) => f.rule === expected) : r.findings.length === 0;
    if (round === 0) {
      if (expected && hit) tp += 1; else if (expected) fn += 1;
      else if (hit) tn += 1; else fp += 1;
    }
  }
}
const scanMs = Number(process.hrtime.bigint() - started) / 1e6;
const localStarted = process.hrtime.bigint();
let localFindings = 0;
for (let round = 0; round < 200; round += 1) {
  localFindings += local.analyzeAddedLines(CASES.map(([code], i) => ({ filename: `src/f${i}.js`, patch: patch(code) }))).findings.length;
}
const localMs = Number(process.hrtime.bigint() - localStarted) / 1e6;
console.log(JSON.stringify({
  fixtureCases: CASES.length, scan: { tp, fp, fn, tn,
    precision: tp + fp ? Number((tp / (tp + fp)).toFixed(3)) : 1,
    recall: tp + fn ? Number((tp / (tp + fn)).toFixed(3)) : 1,
    msPer200Rounds: Number(scanMs.toFixed(1)) },
  local: { findingsPerRound: localFindings / 200, msPer200Rounds: Number(localMs.toFixed(1)),
    weights: local.weightsMeta },
  node: process.version,
}, null, 2));
