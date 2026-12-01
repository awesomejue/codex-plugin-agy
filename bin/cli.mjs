#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as runRole, resolveExecutable } from '../scripts/bridge.mjs';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pluginId = 'codex-plugin-agy';

const helpText = `Usage: codex-plugin-agy [command] [args]

Commands:
  install [--reinstall]   Validate and install the plugin into Antigravity (default)
  uninstall               Uninstall the plugin from Antigravity
  validate                Run strict Antigravity plugin validation
  audit [args...]         Run the Astra auditor directly
  dev [args...]           Run the Sol coding agent directly
  ops [args...]           Run the Terra computer-use operator directly
  -h, --help              Show this help message
`;

function runAgy(args, { allowFailure = false } = {}) {
  const agyBin = resolveExecutable('agy', process.cwd());
  const result = spawnSync(agyBin, args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) {
    if (result.error.code === 'ENOENT') {
      console.error('codex-plugin-agy: Antigravity CLI (`agy`) was not found on PATH.');
    } else {
      console.error(`codex-plugin-agy: failed to run agy (${result.error.code ?? result.error.message}).`);
    }
    process.exit(1);
  }
  if (!allowFailure && result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  return result.status ?? 0;
}

const args = process.argv.slice(2);
const cmd = args[0] ?? 'install';

if (cmd === '-h' || cmd === '--help' || cmd === 'help') {
  console.log(helpText);
  process.exit(0);
}

if (cmd === 'install') {
  const rest = args.slice(1);
  const reinstall = rest.includes('--reinstall');
  const unknown = rest.filter((a) => a !== '--reinstall');
  if (unknown.length > 0) {
    console.error(`codex-plugin-agy: unknown install option(s): ${unknown.join(' ')}`);
    process.exit(1);
  }
  runAgy(['plugin', 'validate', '--strict', pkgRoot]);
  if (reinstall) {
    runAgy(['plugin', 'uninstall', pluginId], { allowFailure: true });
  }
  const status = runAgy(['plugin', 'install', pkgRoot], { allowFailure: true });
  if (status !== 0 && !reinstall) {
    runAgy(['plugin', 'uninstall', pluginId], { allowFailure: true });
    runAgy(['plugin', 'install', pkgRoot]);
  }
  process.exit(0);
}

if (cmd === 'uninstall') {
  runAgy(['plugin', 'uninstall', pluginId]);
  process.exit(0);
}

if (cmd === 'validate') {
  runAgy(['plugin', 'validate', '--strict', pkgRoot]);
  process.exit(0);
}

if (cmd === 'audit' || cmd === 'dev' || cmd === 'ops') {
  process.argv = [process.argv[0], process.argv[1], ...args.slice(1)];
  await runRole(cmd);
  process.exit(process.exitCode ?? 0);
}

console.error(`codex-plugin-agy: unknown command "${cmd}". Run with --help for usage.`);
process.exit(1);
