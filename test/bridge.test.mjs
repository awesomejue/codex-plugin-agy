import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveExecutable, resolveModel, resolveModelForFamily } from '../scripts/bridge.mjs';

const gitBin = resolveExecutable('git');
const entry = {
  audit: fileURLToPath(new URL('../skills/codex-audit/scripts/audit.mjs', import.meta.url)),
  dev: fileURLToPath(new URL('../skills/codex-dev/scripts/dev.mjs', import.meta.url)),
  ops: fileURLToPath(new URL('../skills/codex-ops/scripts/ops.mjs', import.meta.url)),
};

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'codex-plugin-agy-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  const call = join(dir, 'call.json');
  const state = join(dir, 'sessions.json');
  mkdirSync(repo);
  mkdirSync(bin);

  const git = (...args) => {
    const result = spawnSync(gitBin, args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    return result.stdout.trim();
  };
  const commit = (message) => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '--allow-empty', '-m', message);
  git('init', '-q', '-b', 'main');
  commit('fixture');

  const binary = join(bin, 'codex');
  writeFileSync(binary, `#!/usr/bin/env node
const fs = require('node:fs');
if (process.env.FIXTURE_SANDBOX === 'oserror') {
  console.error('PRIVATE_DETAIL\\nError: Operation not permitted (os error 1)');
  process.exit(1);
}
if (process.env.FIXTURE_SANDBOX === 'appserver') {
  console.error('PRIVATE_DETAIL: failed to initialize in-process app-server client: Operation not permitted');
  process.exit(1);
}
const prompt = fs.readFileSync(0, 'utf8');
fs.writeFileSync(process.env.FIXTURE_CALL, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
  prompt,
}));
if (process.env.FIXTURE_LATE_OSERROR) {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'thr_late' }));
  console.log(JSON.stringify({ type: 'turn.started' }));
  console.error('Error: Operation not permitted (os error 1)');
  process.exit(1);
}
const answer = process.env.FIXTURE_ANSWER || 'Final answer';
const threadId = process.env.FIXTURE_THREAD_ID || 'thr_12345';
for (const event of [
  { type: 'thread.started', thread_id: threadId },
  { type: 'turn.started' },
  { type: 'item.completed', item: { type: 'agent_message', text: answer } },
  ...(process.env.FIXTURE_FAIL ? [{ type: 'turn.failed', error: { message: 'synthetic failure' } }] : [{ type: 'turn.completed' }]),
]) console.log(JSON.stringify(event));
`);
  chmodSync(binary, 0o755);

  const run = (role, args = [], input = '', extra = {}, cwd = repo) => spawnSync(process.execPath, [entry[role], ...args], {
    cwd,
    input,
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      PATH: bin + delimiter + process.env.PATH,
      FIXTURE_CALL: call,
      CODEX_AGY_STATE_FILE: state,
      CODEX_MODELS_CACHE_FILE: join(dir, 'nonexistent-models-cache.json'),
      ...extra,
    },
  });

  return { dir, repo, bin, git, commit, call, state, run, read: () => JSON.parse(readFileSync(call, 'utf8')) };
}

test('audit uses gpt-6.2-astra, read-only, output-schema, and filters over-engineering / over-sanitization', (t) => {
  const f = fixture(t);
  const auditJson = JSON.stringify({
    summary: 'Found one real race condition and three noisy items.',
    findings: [
      {
        title: 'Concurrent write loses session update',
        location: 'scripts/bridge.mjs:92',
        severity: 'high',
        category: 'concurrency',
        concrete_trigger: 'Two parallel dev runs write sessions.json at the same time.',
        minimal_fix: 'Write to a temp file and rename atomically.',
        confidence: 'high',
      },
      {
        title: 'Introduce abstract provider factory',
        location: 'scripts/bridge.mjs:1',
        severity: 'medium',
        category: 'over_engineering',
        concrete_trigger: 'Future hypothetical backend might differ.',
        minimal_fix: 'Create a Strategy pattern hierarchy.',
        confidence: 'medium',
      },
      {
        title: 'Hide local stderr path from developer',
        location: 'scripts/bridge.mjs:50',
        severity: 'medium',
        category: 'over_sanitization',
        concrete_trigger: 'Developer sees local file path in error.',
        minimal_fix: 'Strip all paths.',
        confidence: 'high',
      },
      {
        title: 'Empty trigger item should be dropped',
        location: 'scripts/bridge.mjs:10',
        severity: 'medium',
        category: 'bug',
        concrete_trigger: '   ',
        minimal_fix: 'Do something.',
        confidence: 'medium',
      },
    ],
  });

  const r = f.run('audit', ['--uncommitted'], '', { FIXTURE_ANSWER: auditJson });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Concurrent write loses session update/);
  assert.doesNotMatch(r.stdout, /abstract provider factory/);
  assert.doesNotMatch(r.stdout, /Hide local stderr path/);
  assert.doesNotMatch(r.stdout, /Empty trigger item/);
  assert.match(r.stdout, /Filtered out 3/);

  const call = f.read();
  assert.ok(call.args.includes('gpt-6.2-astra'));
  assert.ok(call.args.includes('read-only'));
  assert.ok(call.args.includes('--ignore-user-config'));
  assert.ok(call.args.includes('--ephemeral'));
  assert.ok(call.args.includes('--output-schema'));
  assert.ok(!existsSync(f.state));

  const rawRes = f.run('audit', ['--uncommitted', '--raw'], '', { FIXTURE_ANSWER: auditJson });
  assert.equal(rawRes.status, 0, rawRes.stderr);
  assert.match(rawRes.stdout, /abstract provider factory/);
  assert.match(rawRes.stdout, /Hide local stderr path/);
});

test('audit --base uses the merge-base of diverged branches and rejects invalid refs', (t) => {
  const f = fixture(t);
  const mergeBase = f.git('rev-parse', 'HEAD');
  f.git('branch', 'feature');
  f.commit('main change');
  const mainTip = f.git('rev-parse', 'main');
  f.git('switch', '-q', 'feature');
  f.commit('feature change');
  const r = f.run('audit', ['--base', 'main'], '', {
    FIXTURE_ANSWER: JSON.stringify({ summary: 'Clean.', findings: [] }),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(f.read().prompt.includes(`git diff ${mergeBase}`));
  assert.ok(!f.read().prompt.includes(mainTip));
  assert.match(r.stdout, /No high-signal defects found/);

  const bad = f.run('audit', ['--base', 'nonexistent-ref']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Base must resolve to an existing Git commit/);
});

test('audit --base rejects an unrelated history before launching Codex', (t) => {
  const f = fixture(t);
  f.git('switch', '--orphan', 'unrelated');
  f.commit('unrelated root');

  const r = f.run('audit', ['--base', 'main']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No common merge-base between HEAD and main\./);
  assert.ok(!existsSync(f.call));
});

test('dev uses gpt-6.2-sol, workspace-write, persists session, and supports --resume', (t) => {
  const f = fixture(t);
  const first = f.run('dev', ['--msg', 'Implement feature X'], '', { FIXTURE_THREAD_ID: 'thr_dev_1' });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /Final answer/);
  assert.match(first.stdout, /`thr_dev_1` \(use `--resume` to continue\)/);

  const call1 = f.read();
  assert.ok(call1.args.includes('gpt-6.2-sol'));
  assert.ok(call1.args.includes('workspace-write'));
  assert.ok(call1.args.includes('--ignore-user-config'));
  assert.ok(!call1.args.includes('--ephemeral'));
  assert.equal(call1.prompt, 'Implement feature X');

  const second = f.run('dev', ['--resume', '--msg', 'Fix failing test']);
  assert.equal(second.status, 0, second.stderr);
  const call2 = f.read();
  assert.ok(call2.args.includes('resume'));
  assert.ok(call2.args.includes('thr_dev_1'));
  assert.equal(call2.prompt, 'Fix failing test');
});

test('dev --worktree uses user config and omits the primary checkout status', (t) => {
  const f = fixture(t);
  writeFileSync(join(f.repo, 'primary.txt'), 'Primary checkout change');
  const r = f.run('dev', ['--worktree', '--msg', 'Isolated task']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(f.read().args.includes('--worktree'));
  assert.ok(!f.read().args.includes('--ignore-user-config'));
  assert.doesNotMatch(r.stdout, /Workspace changes:|primary\.txt/);
});

test('dev supports --with-user-config without --worktree', (t) => {
  const f = fixture(t);
  const r = f.run('dev', ['--with-user-config', '--msg', 'Use local config']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!f.read().args.includes('--ignore-user-config'));
});

test('dev rejects --worktree with --resume or --session before launching Codex', (t) => {
  const f = fixture(t);
  for (const flags of [['--resume'], ['--session', 'thr_explicit']]) {
    const r = f.run('dev', ['--worktree', ...flags, '--msg', 'Isolated task']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /--worktree cannot be combined with --resume or --session\./);
    assert.ok(!existsSync(f.call));
  }
});

test('a failed dev or ops turn can be resumed using its new session', (t) => {
  const f = fixture(t);
  for (const role of ['dev', 'ops']) {
    const threadId = `thr_${role}_failed`;
    const failed = f.run(role, ['--msg', 'First turn'], '', { FIXTURE_FAIL: '1', FIXTURE_THREAD_ID: threadId });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Codex failed: synthetic failure/);

    const resumed = f.run(role, ['--resume', '--msg', 'Try again']);
    assert.equal(resumed.status, 0, resumed.stderr);
    assert.ok(f.read().args.includes(threadId));
  }
});

test('dev footer gives the explicit session flag when persistence fails', (t) => {
  const f = fixture(t);
  const r = f.run('dev', ['--msg', 'Complete without a session cache'], '', { CODEX_AGY_STATE_FILE: f.repo });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /use `--session thr_12345` to continue/);
  assert.doesNotMatch(r.stdout, /--resume/);
});

test('dev footer preserves the leading space on the first unstaged status line', (t) => {
  const f = fixture(t);
  const file = join(f.repo, 'tracked.txt');
  writeFileSync(file, 'original\n');
  f.git('add', 'tracked.txt');
  f.commit('track file');
  writeFileSync(file, 'modified\n');

  const r = f.run('dev', ['--msg', 'Show workspace changes']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Workspace changes:\n```\n M tracked\.txt\n```/);
});

test('dev still prints the answer and session when the optional status command throws', (t) => {
  const f = fixture(t);
  const binary = join(f.bin, 'git');
  writeFileSync(binary, `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === 'status') {
  process.stdout.write('x'.repeat(256 * 1024));
} else {
  process.exitCode = spawnSync(process.env.FIXTURE_GIT_BIN, args, { stdio: 'inherit' }).status ?? 1;
}
`);
  chmodSync(binary, 0o755);

  const r = f.run('dev', ['--msg', 'Complete despite the status error'], '', { FIXTURE_GIT_BIN: gitBin });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Final answer/);
  assert.match(r.stdout, /use `--resume` to continue/);
  assert.doesNotMatch(r.stdout, /Workspace changes:/);
});

test('ops uses gpt-6.1-terra, keeps user config/hooks, works outside git repo, and resumes', (t) => {
  const f = fixture(t);
  const r1 = f.run('ops', ['--msg', 'Open Chrome and check layout'], '', { FIXTURE_THREAD_ID: 'thr_ops_1' }, f.dir);
  assert.equal(r1.status, 0, r1.stderr);
  const call1 = f.read();
  assert.ok(call1.args.includes('gpt-6.1-terra'));
  assert.ok(call1.args.includes('danger-full-access'));
  assert.ok(call1.args.includes('--skip-git-repo-check'));
  assert.ok(!call1.args.includes('--ignore-user-config'));
  assert.ok(!call1.args.includes('--disable'));

  const r2 = f.run('ops', ['--resume', '--msg', 'Click submit'], '', {}, f.dir);
  assert.equal(r2.status, 0, r2.stderr);
  const call2 = f.read();
  assert.ok(call2.args.includes('resume'));
  assert.ok(call2.args.includes('thr_ops_1'));
});

test('startup sandbox failures report host sandbox diagnostic, while post-start failures do not', (t) => {
  const f = fixture(t);
  for (const mode of ['oserror', 'appserver']) {
    const r = f.run('dev', ['--msg', 'synthetic'], '', { FIXTURE_SANDBOX: mode });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /could not start in this host sandbox/);
    assert.doesNotMatch(r.stderr, /PRIVATE_DETAIL/);
  }

  const late = f.run('dev', ['--msg', 'synthetic'], '', { FIXTURE_LATE_OSERROR: '1' });
  assert.equal(late.status, 1);
  assert.doesNotMatch(late.stderr, /could not start in this host sandbox/);
  assert.match(late.stderr, /did not complete/);
});

test('resolveExecutable resolves relative and empty PATH entries against cwd and skips dirs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'codex-resolve-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const badDir = join(dir, 'bad');
  const dirNamedTool = join(badDir, 'mytool');
  const relDir = join(dir, 'relbin');
  const toolFile = join(relDir, 'mytool');
  mkdirSync(dirNamedTool, { recursive: true });
  mkdirSync(relDir, { recursive: true });
  writeFileSync(toolFile, '#!/bin/sh\necho ok\n');
  chmodSync(toolFile, 0o755);

  const resolvedRel = resolveExecutable('mytool', dir, [join(dir, 'missing'), badDir, 'relbin'].join(delimiter));
  assert.equal(resolvedRel, toolFile);

  const cwdTool = join(dir, 'cwdtool');
  writeFileSync(cwdTool, '#!/bin/sh\necho ok\n');
  chmodSync(cwdTool, 0o755);
  const resolvedEmpty = resolveExecutable('cwdtool', dir, `${delimiter}${badDir}`);
  assert.equal(resolvedEmpty, cwdTool);
});

test('resolveModelForFamily picks highest visible version and respects fallback/overrides', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'codex-model-cache-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cache = join(dir, 'models_cache.json');
  writeFileSync(cache, JSON.stringify({
    models: [
      { slug: 'gpt-6-astra', visibility: 'list', priority: 6, supported_in_api: true },
      { slug: 'gpt-7.1-astra', visibility: 'hide', priority: 1, supported_in_api: true },
      { slug: 'gpt-6.5-astra', visibility: 'list', priority: 3, supported_in_api: true },
      { slug: 'gpt-6.2-astra', visibility: 'list', priority: 2, supported_in_api: true },
      { slug: 'gpt-6.3-terra', visibility: 'list', priority: 2, supported_in_api: true },
    ],
  }));

  assert.equal(resolveModelForFamily('astra', cache), 'gpt-6.5-astra');
  assert.equal(resolveModelForFamily('terra', cache), 'gpt-6.3-terra');
  assert.equal(resolveModelForFamily('sol', cache), null);

  assert.equal(
    resolveModel({ modelFamily: 'astra', fallbackModel: 'gpt-6.2-astra' }, null, cache),
    'gpt-6.5-astra',
  );
  assert.equal(
    resolveModel({ modelFamily: 'sol', fallbackModel: 'gpt-6.2-sol' }, null, cache),
    'gpt-6.2-sol',
  );
  assert.equal(
    resolveModel({ modelFamily: 'astra', fallbackModel: 'gpt-6.2-astra' }, 'gpt-custom-astra', cache),
    'gpt-custom-astra',
  );
  assert.equal(
    resolveModel({ modelFamily: 'astra', fallbackModel: 'gpt-6.2-astra' }, null, join(dir, 'missing.json')),
    'gpt-6.2-astra',
  );
});

test('audit dynamically resolves latest astra from CODEX_MODELS_CACHE_FILE', (t) => {
  const f = fixture(t);
  const cache = join(f.dir, 'models_cache.json');
  writeFileSync(cache, JSON.stringify({
    models: [
      { slug: 'gpt-6.2-astra', visibility: 'list', priority: 2, supported_in_api: true },
      { slug: 'gpt-7-astra', visibility: 'list', priority: 1, supported_in_api: true },
    ],
  }));
  const r = f.run('audit', ['--uncommitted'], '', {
    CODEX_MODELS_CACHE_FILE: cache,
    FIXTURE_ANSWER: JSON.stringify({ summary: 'Clean.', findings: [] }),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(f.read().args.includes('gpt-7-astra'));
});

test('dev enables workspace-write network access by default, and supports --no-network and --full-access', (t) => {
  const f = fixture(t);

  const def = f.run('dev', ['--msg', 'Install deps and run tests']);
  assert.equal(def.status, 0, def.stderr);
  const defArgs = f.read().args;
  assert.ok(defArgs.includes('workspace-write'));
  assert.ok(defArgs.includes('sandbox_workspace_write.network_access=true'));

  const offline = f.run('dev', ['--no-network', '--msg', 'Offline edit']);
  assert.equal(offline.status, 0, offline.stderr);
  const offArgs = f.read().args;
  assert.ok(offArgs.includes('workspace-write'));
  assert.ok(!offArgs.includes('sandbox_workspace_write.network_access=true'));

  const full = f.run('dev', ['--full-access', '--msg', 'Use host tool']);
  assert.equal(full.status, 0, full.stderr);
  const fullArgs = f.read().args;
  assert.ok(fullArgs.includes('danger-full-access'));
  assert.ok(!fullArgs.includes('sandbox_workspace_write.network_access=true'));
});

test('bin/cli.mjs supports --help, install/uninstall via agy, and direct role dispatch', (t) => {
  const f = fixture(t);
  const cliPath = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
  const agyLog = join(f.dir, 'agy.log');
  const agyStub = join(f.dir, 'bin', 'agy');
  writeFileSync(agyStub, `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(process.env.FIXTURE_AGY_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
`);
  chmodSync(agyStub, 0o755);

  const runCli = (args, extra = {}) => spawnSync(process.execPath, [cliPath, ...args], {
    cwd: f.repo,
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      PATH: join(f.dir, 'bin') + delimiter + process.env.PATH,
      FIXTURE_CALL: f.call,
      FIXTURE_AGY_LOG: agyLog,
      CODEX_AGY_STATE_FILE: f.state,
      CODEX_MODELS_CACHE_FILE: join(f.dir, 'nonexistent-models-cache.json'),
      ...extra,
    },
  });

  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: codex-plugin-agy/);

  const install = runCli(['install']);
  assert.equal(install.status, 0, install.stderr);
  const calls = readFileSync(agyLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(calls[0][0], 'plugin');
  assert.equal(calls[0][1], 'validate');
  assert.equal(calls[1][0], 'plugin');
  assert.equal(calls[1][1], 'install');

  const direct = runCli(['dev', '--msg', 'Run via npx cli']);
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(f.read().prompt, 'Run via npx cli');
});

test('bundled skill directories are in sync and run standalone when copied (npx skills add)', (t) => {
  const f = fixture(t);
  const root = fileURLToPath(new URL('..', import.meta.url));
  const rootBridge = readFileSync(join(root, 'scripts', 'bridge.mjs'), 'utf8');
  const rootProfiles = readFileSync(join(root, 'config', 'profiles.json'), 'utf8');
  const rootSchema = readFileSync(join(root, 'config', 'audit.schema.json'), 'utf8');

  for (const skill of ['codex-audit', 'codex-dev', 'codex-ops']) {
    const dir = join(root, 'skills', skill, 'scripts');
    assert.equal(readFileSync(join(dir, 'bridge.mjs'), 'utf8'), rootBridge, `${skill}/scripts/bridge.mjs out of sync`);
    assert.equal(readFileSync(join(dir, 'profiles.json'), 'utf8'), rootProfiles, `${skill}/scripts/profiles.json out of sync`);
  }
  assert.equal(
    readFileSync(join(root, 'skills', 'codex-audit', 'scripts', 'audit.schema.json'), 'utf8'),
    rootSchema,
    'codex-audit/scripts/audit.schema.json out of sync',
  );

  // Simulate `npx skills add` copying ONLY the single skill directory to an isolated location.
  const isolatedAudit = join(f.dir, 'isolated-codex-audit');
  cpSync(join(root, 'skills', 'codex-audit'), isolatedAudit, { recursive: true });
  const r = spawnSync(process.execPath, [join(isolatedAudit, 'scripts', 'audit.mjs'), '--uncommitted'], {
    cwd: f.repo,
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      PATH: join(f.dir, 'bin') + delimiter + process.env.PATH,
      FIXTURE_CALL: f.call,
      CODEX_AGY_STATE_FILE: f.state,
      CODEX_MODELS_CACHE_FILE: join(f.dir, 'nonexistent-models-cache.json'),
      FIXTURE_ANSWER: JSON.stringify({ summary: 'Standalone OK.', findings: [] }),
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Standalone OK/);
});
