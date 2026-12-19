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

const { gravionShadowMode, recordGravionShadow, reviewPullRequest } = require('../src/review');
const { mergeConfig } = require('../src/config');
test('shadow mode is the default, active is explicit opt-in',()=>{
  assert.equal(gravionShadowMode({}),true);
  assert.equal(gravionShadowMode({GRAVION_LOCAL_MODE:'shadow'}),true);
  assert.equal(gravionShadowMode({GRAVION_LOCAL_MODE:'active'}),false);});
test('shadow record carries score metadata only, never code',()=>{
  const logs=[]; const core={info:(m)=>logs.push(m),warning(){}};
  const rec=recordGravionShadow({core,pr:{number:7},files:file('@@ -1 +1 @@\n+query = "SELECT * FROM users WHERE id = " + user_input')});
  assert.equal(rec.mode,'shadow'); assert.equal(rec.posted,false); assert.equal(rec.findings,1);
  assert.equal(rec.categories.sql_injection,1); assert.ok(!logs.join(' ').includes('SELECT'));});
test('shadow mode posts no local findings, only records the score',async()=>{
  let reviews=0; const logs=[];
  const github={rest:{pulls:{
    listReviews:async()=>({data:[]}),
    listFiles:async()=>({data:[{filename:'a.js',patch:'@@ -1 +1 @@\n+query = "SELECT * FROM users WHERE id = " + user_input'}]}),
    createReview:async()=>{reviews+=1;}}}};
  const out=await reviewPullRequest({github,
    context:{repo:{owner:'o',repo:'r'},payload:{pull_request:{number:7,head:{sha:'abc'},additions:1,deletions:0}}},
    env:{GRAVION_AI_PROVIDER:'gravion-local'},
    config:mergeConfig({dryRun:true}),core:{info:(m)=>logs.push(m),warning(){}}});
  assert.equal(reviews,0); assert.equal(out.gravionShadow.posted,false);
  assert.equal(out.gravionShadow.findings,1);
  assert.ok(logs.some((l)=>l.includes('gravion_shadow_score')));});
