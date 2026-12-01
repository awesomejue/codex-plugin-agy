import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = {
  review: fileURLToPath(new URL('../skills/codex-local-review/scripts/review.mjs', import.meta.url)),
  task: fileURLToPath(new URL('../skills/codex-task/scripts/task.mjs', import.meta.url)),
};

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jay-codex-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  const call = join(dir, 'call.json');
  mkdirSync(repo);
  mkdirSync(bin);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'fixture');
  const binary = join(bin, 'codex');
  writeFileSync(binary, `#!/usr/bin/env node
const fs = require('node:fs');
if (process.env.FIXTURE_SANDBOX) {
  console.error('PRIVATE_DETAIL: failed to initialize in-process app-server client: Operation not permitted');
  process.exit(1);
}
fs.writeFileSync(process.env.FIXTURE_CALL, JSON.stringify({args: process.argv.slice(2), cwd: process.cwd(), prompt: fs.readFileSync(0,'utf8')}));
for (const event of [
  { type:'item.completed', item: {type:'command_execution', aggregated_output:'PRIVATE_COMMAND_OUTPUT'} },
  { type:'item.completed', item: {type:'agent_message',text:'Intermediate text'} },
  { type:'item.completed', item: {type:'agent_message',text:'Final answer'} },
  ...(process.env.FIXTURE_FAIL ? [{type:'turn.failed'}] : [{type:'turn.completed'}]),
]) console.log(JSON.stringify(event));
`);
  chmodSync(binary, 0o755);
  const run = (key, args = [], input = '', extra = {}) => spawnSync(process.execPath, [entry[key], ...args], {
    cwd: repo, input, encoding: 'utf8', timeout: 10_000,
    env: { ...process.env, PATH: bin + delimiter + process.env.PATH, FIXTURE_CALL: call, ...extra },
  });
  return { dir, repo, git, call, run, read: () => JSON.parse(readFileSync(call, 'utf8')) };
}

test('task sends a multiline prompt literally on stdin and returns only final text', (t) => {
  const f = fixture(t);
  const task = '第一行\n$(not-a-command) `backticks` --workspace-write\n';
  const r = f.run('task', [], task);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'Final answer\n');
  assert.equal(f.read().prompt, task);
  assert.deepEqual(f.read().args, [
    '--ask-for-approval', 'never', 'exec', '--sandbox', 'read-only',
    '--disable', 'hooks', '--ignore-user-config', '--ephemeral', '--json', '-',
  ]);
});

test('review runs at git root and resolves an explicit base to a commit ID', (t) => {
  const f = fixture(t);
  assert.equal(f.run('review', ['--base', 'main']).status, 0);
  assert.deepEqual(f.read().args.slice(-3), ['review', '--base', f.git('rev-parse', 'HEAD')]);
  assert.match(f.read().cwd, /[/\\]repo$/);
  assert.equal(f.read().prompt, '');
});

test('review default selects uncommitted changes', (t) => {
  const f = fixture(t);
  assert.equal(f.run('review').status, 0);
  assert.deepEqual(f.read().args.slice(-2), ['review', '--uncommitted']);
});

test('rejects arbitrary flags, invalid refs and empty or oversized prompts before spawning', (t) => {
  const f = fixture(t);
  for (const [key, args, input] of [
    ['review', ['--base', '--help'], ''], ['review', ['--base', 'missing'], ''],
    ['task', ['--sandbox', 'workspace-write'], ''], ['task', [], '  '], ['task', [], '中'.repeat(8001)],
  ]) assert.equal(f.run(key, args, input).status, 1);
  assert.throws(() => readFileSync(f.call), { code: 'ENOENT' });
});

test('a failed JSON turn never returns a partial result as success', (t) => {
  const f = fixture(t);
  const r = f.run('task', ['--msg', 'synthetic task'], '', { FIXTURE_FAIL: '1' });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /did not complete/);
});

test('refuses to run outside a Git working tree', (t) => {
  const f = fixture(t);
  const r = spawnSync(process.execPath, [entry.review], { cwd: f.dir, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /inside the intended Git working tree/);
});

test('sandbox initialization failure reports a safe diagnostic, not raw stderr', (t) => {
  const f = fixture(t);
  const r = f.run('task', ['--msg', 'synthetic task'], '', { FIXTURE_SANDBOX: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /could not start in this host sandbox/);
  assert.doesNotMatch(r.stderr, /PRIVATE_DETAIL/);
});
