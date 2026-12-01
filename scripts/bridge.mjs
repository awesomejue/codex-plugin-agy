import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const usage = {
  review: 'Usage: node review.mjs [--uncommitted | --base <git-ref>]',
  task: 'Usage: node task.mjs [--msg <one argument>] (otherwise read prompt from stdin)',
};
const maxPromptBytes = 24_000;
const maxEventsBytes = 16 * 1024 ** 2;
const timeoutMs = 180_000;

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, maxBuffer: 65536 });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

function reviewArgs(root, args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--uncommitted')) return ['review', '--uncommitted'];
  if (args.length !== 2 || args[0] !== '--base' || !args[1] || args[1].startsWith('-') || /[\x00-\x20\x7f]/u.test(args[1])) {
    throw new Error(usage.review);
  }
  const commit = git(root, ['rev-parse', '--verify', '--end-of-options', args[1] + '^{commit}']);
  if (!commit || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw new Error('Base must resolve to an existing Git commit.');
  return ['review', '--base', commit];
}

async function taskPrompt(args) {
  let prompt;
  if (args.length === 2 && args[0] === '--msg') prompt = args[1];
  else if (args.length === 0 && !process.stdin.isTTY) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > maxPromptBytes) throw new Error('Prompt exceeds 24,000 bytes.');
      chunks.push(chunk);
    }
    prompt = Buffer.concat(chunks).toString('utf8');
  } else throw new Error(usage.task);
  if (!prompt.trim() || prompt.includes('\0')) throw new Error('A non-empty text prompt is required.');
  if (Buffer.byteLength(prompt) > maxPromptBytes) throw new Error('Prompt exceeds 24,000 bytes.');
  return prompt;
}

function runCodex(root, operationArgs, prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn('codex', [
      '--ask-for-approval', 'never', 'exec',
      '--sandbox', 'read-only', '--disable', 'hooks',
      '--ignore-user-config', '--ephemeral', '--json',
      ...operationArgs,
    ], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    let last = '';
    let bytes = 0;
    let completed = false;
    let failed = false;
    let stderrTail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-8192); });
    let stopped = '';
    let killTimer;
    const stop = (reason) => {
      if (stopped) return;
      stopped = reason;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 1500);
      killTimer.unref();
    };
    const timer = setTimeout(() => stop('Codex timed out after 180 seconds.'), timeoutMs);
    const onInt = () => stop('Cancelled.');
    const onTerm = () => stop('Terminated.');
    process.once('SIGINT', onInt);
    process.once('SIGTERM', onTerm);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxEventsBytes) stop('Codex event output exceeded the limit.');
    });
    lines.on('line', (line) => {
      if (stopped) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event?.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
        last = event.item.text;
      } else if (event?.type === 'turn.completed') completed = true;
      else if (event?.type === 'turn.failed') failed = true;
    });
    child.stdin.on('error', (error) => {
      if (!['EPIPE', 'ERR_STREAM_DESTROYED'].includes(error.code)) stop('Could not pass the prompt to Codex.');
    });
    child.stdin.end(prompt);
    let spawnError;
    child.once('error', (error) => { spawnError = error; });
    child.once('close', (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      process.removeListener('SIGINT', onInt);
      process.removeListener('SIGTERM', onTerm);
      lines.close();
      if (stopped) return reject(new Error(stopped));
      if (spawnError?.code === 'ENOENT') return reject(new Error('Codex CLI was not found on PATH.'));
      if (spawnError || code !== 0 || failed || !completed) {
        if (/failed to initialize in-process app-server client:[^\r\n]*operation not permitted/i.test(stderrTail)) {
          return reject(new Error('Codex app-server could not start in this host sandbox. Check the host permissions; the bridge did not change them.'));
        }
        return reject(new Error('Codex did not complete the run. Check codex login status and confirm the workspace is trusted.'));
      }
      if (!last.trim()) return reject(new Error('Codex completed without a final text result.'));
      resolve(last);
    });
  });
}

export async function main(operation) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
      console.log(usage[operation]);
      return;
    }
    const root = git(process.cwd(), ['rev-parse', '--show-toplevel']);
    if (!root) throw new Error('Run this skill from inside the intended Git working tree.');
    const prompt = operation === 'task' ? await taskPrompt(args) : undefined;
    const command = operation === 'review' ? reviewArgs(root, args) : ['-'];
    console.log(await runCodex(root, command, prompt));
  } catch (error) {
    console.error('codex-bridge: ' + error.message);
    process.exitCode = 1;
  }
}
