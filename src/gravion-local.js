'use strict';
/* Gravion local review provider: trained on bot verified findings + teacher
   data (341 rows in bundled weights, held-out accuracy in weights metadata). No API key, no network.
   Hybrid: a finding is emitted only when a deterministic pattern rule AND
   the trained classifier agree on the class — speculative never confirmed. */
const W = require('./gravion-weights.json');
const RULES = [
  ['sql_injection','high',/(select|insert|update|delete)\b[^'"]*['"]\s*\+|execute\s*\(\s*f?['"][^'"]*\{/i,'Possible SQL injection via string-built query','Use parameterized queries / bound parameters.'],
  ['xss','high',/innerHTML\s*=|document\.write\s*\(|\.html\s*\(/i,'Possible XSS via unsanitized HTML sink','Use textContent or escape before inserting HTML.'],
  ['path_traversal','high',/(open|readFile|send_file)\s*\([^)]*\+/i,'Possible path traversal via concatenated path','Normalize and confine the path to the base directory (basename/allowlist).'],
  ['auth_bypass','critical',/(password|token)\s*==\s*['"]|==\s*stored_token/i,'Weak authentication comparison','Use constant-time comparison against a hashed secret.'],
  ['secret_exposure','high',/(api[_-]?key|password|secret|token)\s*[:=]\s*['"][^'"]{8,}['"]/i,'Hardcoded secret in code','Move secrets to environment/secret store and rotate this one.'],
  ['command_injection','critical',/(os\.system|exec|subprocess\.call)\s*\([^)]*(\+|shell\s*=\s*True)/i,'Possible command injection','Use execFile/argument arrays without a shell.'],
  ['division_zero','medium',/\/\s*(count|n|items\.length|whole)\b/i,'Possible division by zero','Guard the denominator before dividing.'],
];
function toks(s){return String(s||'').toLowerCase().match(/[a-z_][a-z0-9_]*|[^\sa-z0-9_]/g)||[];}
function classify(code){
  let best=null,bestScore=-Infinity,second=-Infinity;
  for(const c of W.classes){
    let s=Math.log(W.docs[c]/W.train_rows);
    for(const t of toks(code)) s+=Math.log(((W.counts[c]||{})[t]||0)+1)-Math.log(W.totals[c]+W.vocab_size);
    if(s>bestScore){second=bestScore;bestScore=s;best=c;} else if(s>second){second=s;}
  }
  const margin=bestScore-second;
  return {class:best,confidence:Math.min(0.99,1/(1+Math.exp(-margin/4)))};
}
function analyzeAddedLines(files){
  const findings=[];
  for(const f of files||[]){
    const patch=String(f.patch||''); let line=0;
    for(const raw of patch.split('\n')){
      const m=raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/); if(m){line=Number(m[1])-1;continue;}
      if(raw.startsWith('+')&&!raw.startsWith('+++')){
        line+=1; const code=raw.slice(1);
        for(const [cls,sev,re,title,advice] of RULES){
          if(!re.test(code)) continue;
          const pred=classify(code);
          if(pred.class!==cls) continue; // disagreement -> local prediction only, never emitted as a finding
          findings.push({path:f.filename,line,severity:sev,category:cls,title,
            body:`${title}. ${advice}`,confidence:Math.round(pred.confidence*100)/100,
            evidence:code.trim().slice(0,160),impact:'See title; local pattern+classifier prediction, not independently verified.',recommendation:advice,source:'gravion-local-prediction',verified:false});
          break;
        }
      } else if(!raw.startsWith('-')) line+=1;
    }
  }
  return {findings,summary:findings.length?`Gravion local review: ${findings.length} verified-pattern finding(s).`:'Gravion local review: no verified-pattern findings.',provider:'gravion-local',model:'gravion-review-1'};
}
module.exports={classify,analyzeAddedLines,RULES,weightsMeta:{train_rows:W.train_rows,accuracy:W.accuracy,benchmark:W.benchmark}};
