'use strict';

// Gravion Bot editor extension: runs the local CLI review on the working
// tree diff and shows findings as diagnostics. Everything is local — the
// CLI needs no account and makes no network calls. The CLI is executed
// with an argument array (never a shell string), and the diff is passed
// on stdin, so file names from the repository cannot inject commands.

const { execFile } = require('node:child_process');
const path = require('node:path');
const { findingsToDiagnostics, summarize } = require('./findings');

let vscode = null;
try { vscode = require('vscode'); } catch { /* unit tests load findings.js only */ }

function run(command, args, { cwd, input = '' } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { cwd, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      // The CLI exits 1 when findings pass the fail-on threshold; that is
      // a successful review, not an error.
      if (error && error.code !== 1) reject(error);
      else resolve(stdout);
    });
    child.stdin.end(input);
  });
}

async function reviewDiff() {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) { vscode.window.showWarningMessage('Gravion: open a folder first.'); return; }
  const cwd = folder.uri.fsPath;
  const config = vscode.workspace.getConfiguration('gravion');
  const cliPath = config.get('cliPath') || 'gravion';
  const baseRef = config.get('baseRef') || 'HEAD';
  if (!/^[\w./~^-]+$/.test(baseRef)) {
    vscode.window.showErrorMessage('Gravion: invalid baseRef setting.');
    return;
  }
  const diff = await run('git', ['diff', baseRef], { cwd });
  if (!diff.trim()) { vscode.window.showInformationMessage('Gravion: no changes to review.'); return; }
  const output = await run(cliPath, ['review', '--format', 'json'], { cwd, input: diff });
  const result = JSON.parse(output);
  const collection = vscode.languages.createDiagnosticCollection('gravion');
  const levels = { error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning,
    information: vscode.DiagnosticSeverity.Information };
  for (const [relativePath, diagnostics] of findingsToDiagnostics(result)) {
    const uri = vscode.Uri.file(path.join(cwd, relativePath));
    collection.set(uri, diagnostics.map((d) => {
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(d.line, 0, d.line, 1), d.message, levels[d.level]);
      diagnostic.source = d.source;
      diagnostic.code = d.code;
      return diagnostic;
    }));
  }
  vscode.window.showInformationMessage(summarize(result));
}

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand('gravion.reviewDiff', () =>
    reviewDiff().catch((error) => vscode.window.showErrorMessage(`Gravion: ${error.message}`))));
}

function deactivate() {}

module.exports = { activate, deactivate };
