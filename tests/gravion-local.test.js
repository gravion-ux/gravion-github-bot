'use strict';
const test=require('node:test'); const assert=require('node:assert');
const g=require('../src/gravion-local');
const file=(patch)=>[{filename:'a.js',patch}];
test('planted SQLi flagged with exact line',()=>{
  const r=g.analyzeAddedLines(file('@@ -1 +1 @@\n+const x=1;\n+query = "SELECT * FROM users WHERE id = " + user_input'));
  assert.equal(r.findings.length,1); assert.equal(r.findings[0].category,'sql_injection'); assert.equal(r.findings[0].line,2);});
test('clean parameterized code not flagged',()=>{
  const r=g.analyzeAddedLines(file('@@ -1 +1 @@\n+db.execute("SELECT * FROM users WHERE id = ?", [id])'));
  assert.equal(r.findings.length,0);});
test('hardcoded secret flagged',()=>{
  const r=g.analyzeAddedLines(file("@@ -1 +1 @@\n+const api_key = 'sk-live-1234567890abcdef'"));
  assert.equal(r.findings[0].category,'secret_exposure');});
test('classifier benchmark metadata present',()=>{assert.equal(g.weightsMeta.benchmark,'5/5');assert.ok(g.weightsMeta.accuracy>0.9);});
test('no patch -> no findings, no throw',()=>{assert.equal(g.analyzeAddedLines([{filename:'x'}]).findings.length,0);});
