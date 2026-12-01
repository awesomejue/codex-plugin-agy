import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
function resolveAsset(filename) {
  const sibling = join(scriptDir, filename);
  if (existsSync(sibling)) return sibling;
  return join(resolve(scriptDir, '..'), 'config', filename);
}
const profilesPath = resolveAsset('profiles.json');
const auditSchemaPath = resolveAsset('audit.schema.json');

const maxPromptBytes = 48_000;
const maxEventsBytes = 32 * 1024 ** 2;

const NOISE_CATEGORIES = new Set([
  'over_engineering',
  'speculative_hardening',
  'over_sanitization',
  'style',
]);

const usage = {
  audit: 'Usage: node audit.mjs [--uncommitted | --base <git-ref>] [--msg <focus>] [--raw] [--model <m>] [--effort <e>] (or stdin)',
  dev: 'Usage: node dev.mjs [--msg <prompt>] [--resume | --session <id> | --worktree] [--with-user-config] [--no-network] [--full-access] [--model <m>] [--effort <e>] (or stdin)',
  ops: 'Usage: node ops.mjs [--msg <prompt>] [--resume | --session <id>] [--model <m>] [--effort <e>] (or stdin)',
};

export function resolveExecutable(name, cwd = process.cwd(), envPath = process.env.PATH ?? '') {
  if (!envPath) return name;
  const rawDirs = envPath.split(delimiter);
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  for (const rawDir of rawDirs) {
    if (process.platform === 'win32' && !rawDir) continue;
    const dir = rawDir === '' ? cwd : resolve(cwd, rawDir);
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      try {
        accessSync(candidate, constants.X_OK);
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // Ignore ENOENT, EACCES, EPERM (e.g. sandbox-blocked PATH dirs), ENOTDIR.
      }
    }
  }
  return name;
}

function git(cwd, args) {
  const result = spawnSync(resolveExecutable('git', cwd), args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5000,
    maxBuffer: 131_072,
  });
  if (result.error) {
    if (result.error.code === 'EPERM') {
      throw new Error('Git could not start in this host sandbox (EPERM). Re-run outside the host sandbox with user permission.');
    }
    if (result.error.code === 'ENOENT') throw new Error('Git CLI was not found on PATH.');
    throw new Error(`Git CLI could not be executed (${result.error.code ?? 'unknown error'}).`);
  }
  if (result.status !== 0) return null;
  return result.stdout.trimEnd();
}

function modelsCacheFiles(explicitCacheFile = null) {
  if (explicitCacheFile) return [explicitCacheFile];
  if (process.env.CODEX_MODELS_CACHE_FILE) return [process.env.CODEX_MODELS_CACHE_FILE];
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  try {
    return readdirSync(codexHome)
      .filter((name) => /^models_cache(?:\.[^.]+)?\.json$/i.test(name))
      .map((name) => join(codexHome, name));
  } catch {
    return [join(codexHome, 'models_cache.json')];
  }
}

function parseSlugVersion(slug) {
  const match = String(slug).match(/(\d+(?:\.\d+)*)/);
  if (!match) return [];
  return match[1].split('.').map((n) => Number(n));
}

function compareVersionsDesc(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function resolveModelForFamily(family, explicitCacheFile = null) {
  if (!family) return null;
  const models = [];
  for (const cacheFile of modelsCacheFiles(explicitCacheFile)) {
    try {
      const parsed = JSON.parse(readFileSync(cacheFile, 'utf8'));
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.models) ? parsed.models : []);
      models.push(...list);
    } catch {
      // Ignore missing or unreadable cache files.
    }
  }
  const suffix = `-${family.toLowerCase()}`;
  const candidates = models.filter((entry) => {
    if (!entry || typeof entry.slug !== 'string') return false;
    if (entry.supported_in_api === false) return false;
    if (entry.visibility === 'hide') return false;
    const slugLower = entry.slug.toLowerCase();
    return slugLower === family.toLowerCase() || slugLower.endsWith(suffix);
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const verDiff = compareVersionsDesc(parseSlugVersion(a.slug), parseSlugVersion(b.slug));
    if (verDiff !== 0) return verDiff;
    const prioA = typeof a.priority === 'number' ? a.priority : Number.POSITIVE_INFINITY;
    const prioB = typeof b.priority === 'number' ? b.priority : Number.POSITIVE_INFINITY;
    return prioA - prioB;
  });
  return candidates[0].slug;
}

export function resolveModel(profile, explicitModel = null, explicitCacheFile = null) {
  if (explicitModel) return explicitModel;
  if (profile?.model) return profile.model;
  if (profile?.modelFamily) {
    const discovered = resolveModelForFamily(profile.modelFamily, explicitCacheFile);
    if (discovered) return discovered;
  }
  return profile?.fallbackModel ?? null;
}

export function loadProfiles() {
  const profiles = JSON.parse(readFileSync(profilesPath, 'utf8'));
  const envModels = {
    audit: process.env.CODEX_AUDIT_MODEL,
    dev: process.env.CODEX_DEV_MODEL,
    ops: process.env.CODEX_OPS_MODEL,
  };
  for (const [role, model] of Object.entries(envModels)) {
    if (model && profiles[role]) profiles[role].model = model;
  }
  const envTimeout = Number(process.env.CODEX_TIMEOUT_MS);
  if (Number.isFinite(envTimeout) && envTimeout >= 10_000) {
    for (const profile of Object.values(profiles)) profile.timeoutMs = envTimeout;
  }
  return profiles;
}

function stateFilePath() {
  return process.env.CODEX_AGY_STATE_FILE || join(homedir(), '.cache', 'codex-plugin-agy', 'sessions.json');
}

function readState() {
  try {
    return JSON.parse(readFileSync(stateFilePath(), 'utf8'));
  } catch {
    return {};
  }
}

function saveSessionId(role, cwd, threadId) {
  if (!threadId) return false;
  try {
    const file = stateFilePath();
    mkdirSync(dirname(file), { recursive: true });
    const state = readState();
    state[`${role}:${cwd}`] = { threadId, updatedAt: new Date().toISOString() };
    writeFileSync(file, JSON.stringify(state, null, 2));
    return true;
  } catch {
    return false;
  }
}

function loadSessionId(role, cwd) {
  const state = readState();
  return state[`${role}:${cwd}`]?.threadId ?? null;
}

async function readStdin() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > maxPromptBytes) throw new Error(`Prompt exceeds ${maxPromptBytes.toLocaleString()} bytes.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function validatePrompt(prompt) {
  if (!prompt.trim() || prompt.includes('\0')) throw new Error('A non-empty text prompt is required.');
  if (Buffer.byteLength(prompt) > maxPromptBytes) throw new Error(`Prompt exceeds ${maxPromptBytes.toLocaleString()} bytes.`);
  return prompt;
}

function parseFlags(role, argv) {
  const opts = {
    uncommitted: false,
    base: null,
    msg: null,
    raw: false,
    resume: false,
    session: null,
    worktree: false,
    withUserConfig: false,
    noNetwork: false,
    fullAccess: false,
    model: null,
    effort: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(usage[role]);
      i += 1;
      return argv[i];
    };
    if (arg === '--model' || arg === '-m') opts.model = next();
    else if (arg === '--effort') opts.effort = next();
    else if (arg === '--msg') opts.msg = next();
    else if (role === 'audit' && arg === '--uncommitted') opts.uncommitted = true;
    else if (role === 'audit' && arg === '--base') opts.base = next();
    else if (role === 'audit' && arg === '--raw') opts.raw = true;
    else if ((role === 'dev' || role === 'ops') && arg === '--resume') opts.resume = true;
    else if ((role === 'dev' || role === 'ops') && arg === '--session') opts.session = next();
    else if (role === 'dev' && arg === '--worktree') opts.worktree = true;
    else if (role === 'dev' && arg === '--with-user-config') opts.withUserConfig = true;
    else if (role === 'dev' && arg === '--no-network') opts.noNetwork = true;
    else if (role === 'dev' && arg === '--full-access') opts.fullAccess = true;
    else throw new Error(usage[role]);
  }
  if (opts.uncommitted && opts.base) throw new Error(usage.audit);
  if (opts.worktree && (opts.resume || opts.session)) {
    throw new Error('--worktree cannot be combined with --resume or --session.');
  }
  if (opts.resume && opts.session) throw new Error(usage[role]);
  return opts;
}

function resolveBaseCommit(cwd, ref) {
  if (!ref || ref.startsWith('-') || /[\x00-\x20\x7f]/u.test(ref)) throw new Error(usage.audit);
  const commit = git(cwd, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']);
  if (!commit || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) {
    throw new Error('Base must resolve to an existing Git commit.');
  }
  return commit;
}

export function buildAuditPrompt({ target, extraPrompt }) {
  const lines = [
    'You are acting as a pragmatic, high-signal code auditor.',
    '',
    'Audit target:',
    target,
    '',
    'Strict filtering rules (MUST obey):',
    '1. Report ONLY real defects: functional bugs, broken edge cases, race conditions/concurrency issues, real security vulnerabilities, or real performance regressions.',
    '2. DO NOT over-engineer: never suggest speculative abstractions, premature interfaces/factories, extra config layers, or unrelated refactoring. If you feel tempted, either omit it or classify it as "over_engineering".',
    '3. DO NOT over-sanitize or invent hypothetical threat models: assume local CLI/developer tools run for a trusted local operator unless the code explicitly exposes a network/multi-tenant boundary. Never ask to redact normal developer diagnostics or add paranoid defensive wrappers. If you feel tempted, either omit it or classify it as "over_sanitization" or "speculative_hardening".',
    '4. Every finding MUST include a concrete, reproducible trigger (`concrete_trigger`) and the smallest surgical fix (`minimal_fix`). If you cannot describe a concrete failure scenario, do not report it.',
    '5. Respond strictly matching the required JSON schema.',
  ];
  if (extraPrompt) {
    lines.push('', 'Additional focus from the user:', extraPrompt.trim());
  }
  return lines.join('\n');
}

export function filterAuditFindings(parsed, { raw = false } = {}) {
  const findings = Array.isArray(parsed?.findings) ? parsed.findings : [];
  if (raw) {
    return {
      summary: typeof parsed?.summary === 'string' ? parsed.summary : '',
      kept: findings,
      filteredCount: 0,
    };
  }
  const kept = [];
  let filteredCount = 0;
  for (const item of findings) {
    const isNoiseCategory = NOISE_CATEGORIES.has(item?.category);
    const hasTrigger = typeof item?.concrete_trigger === 'string' && item.concrete_trigger.trim().length > 0;
    const isLowLow = item?.severity === 'low' && item?.confidence === 'low';
    if (isNoiseCategory || !hasTrigger || isLowLow) {
      filteredCount += 1;
    } else {
      kept.push(item);
    }
  }
  return {
    summary: typeof parsed?.summary === 'string' ? parsed.summary : '',
    kept,
    filteredCount,
  };
}

export function formatAuditReport(rawText, { raw = false } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return rawText;
  }
  const { summary, kept, filteredCount } = filterAuditFindings(parsed, { raw });
  const lines = [];
  if (summary) lines.push(summary, '');
  if (kept.length === 0) {
    lines.push('No high-signal defects found.');
  } else {
    for (const f of kept) {
      lines.push(`- **[${String(f.severity || 'medium').toUpperCase()} / ${f.category}]** ${f.title} — \`${f.location}\``);
      lines.push(`  - **Trigger**: ${f.concrete_trigger}`);
      lines.push(`  - **Minimal fix**: ${f.minimal_fix}`);
    }
  }
  if (filteredCount > 0) {
    lines.push('', `_Filtered out ${filteredCount} over-engineering / over-sanitization / low-signal finding(s). Pass \`--raw\` to inspect._`);
  }
  return lines.join('\n');
}

function buildCodexArgs({ role, profile, opts, sessionId, skipGitCheck }) {
  const sandbox = opts.fullAccess ? 'danger-full-access' : profile.sandbox;
  const args = [
    '--ask-for-approval', profile.approvalPolicy,
    '--sandbox', sandbox,
    'exec',
  ];

  const isResume = Boolean(sessionId);
  if (isResume) args.push('resume');

  const model = resolveModel(profile, opts.model);
  if (model) args.push('--model', model);

  const effort = opts.effort || profile.reasoningEffort;
  if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);

  if (sandbox === 'workspace-write' && profile.networkAccess && !opts.noNetwork) {
    args.push('-c', 'sandbox_workspace_write.network_access=true');
  }

  if (profile.disableHooks) args.push('--disable', 'hooks');
  if (profile.ignoreUserConfig && !opts.withUserConfig && !opts.worktree) args.push('--ignore-user-config');
  if (profile.ephemeral && !isResume) args.push('--ephemeral');
  if (skipGitCheck) args.push('--skip-git-repo-check');
  if (opts.worktree && !isResume) args.push('--worktree');
  if (role === 'audit' && !isResume) args.push('--output-schema', auditSchemaPath);

  args.push('--json');
  if (isResume) args.push(sessionId);
  args.push('-');
  return args;
}

function runCodex(cwd, codexArgs, prompt, timeoutMs, onThreadStarted) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(resolveExecutable('codex', cwd), codexArgs, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });
    let last = '';
    let threadId = null;
    let bytes = 0;
    let started = false;
    let completed = false;
    let failed = false;
    let failureMessage = '';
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
    const timer = setTimeout(() => stop(`Codex timed out after ${Math.round(timeoutMs / 1000)} seconds.`), timeoutMs);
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
      if (event?.type === 'thread.started') {
        started = true;
        if (typeof event.thread_id === 'string') {
          threadId = event.thread_id;
          onThreadStarted?.(threadId);
        }
      } else if (event?.type === 'turn.started') {
        started = true;
      } else if (event?.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
        last = event.item.text;
      } else if (event?.type === 'turn.completed') {
        completed = true;
      } else if (event?.type === 'turn.failed') {
        failed = true;
        if (typeof event.error?.message === 'string') failureMessage = event.error.message;
      }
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
      if (spawnError?.code === 'EPERM') {
        return reject(new Error('Codex could not start in this host sandbox (EPERM). Re-run outside the host sandbox with user permission.'));
      }
      if (spawnError || code !== 0 || failed || !completed) {
        const isAppServerDenied = /failed to initialize in-process app-server client:[^\r\n]*operation not permitted/i.test(stderrTail);
        const isStartupOsDenied = !started && /operation not permitted\s*\(os error 1\)/i.test(stderrTail);
        if (isAppServerDenied || isStartupOsDenied) {
          return reject(new Error('Codex could not start in this host sandbox (Operation not permitted). Re-run outside the host sandbox with user permission.'));
        }
        if (failureMessage) return reject(new Error(`Codex failed: ${failureMessage}`));
        return reject(new Error('Codex did not complete the run. Check codex login status and confirm the workspace is trusted.'));
      }
      if (!last.trim()) return reject(new Error('Codex completed without a final text result.'));
      resolvePromise({ text: last, threadId });
    });
  });
}

export async function main(role) {
  try {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && ['-h', '--help'].includes(argv[0])) {
      console.log(usage[role]);
      return;
    }

    const profiles = loadProfiles();
    const profile = profiles[role];
    if (!profile) throw new Error(`Unknown role: ${role}`);

    const opts = parseFlags(role, argv);
    const stdinText = opts.msg === null ? await readStdin() : '';
    const rawUserPrompt = opts.msg !== null ? opts.msg : stdinText;

    let cwd = process.cwd();
    let inGit = false;
    if (role !== 'ops') {
      const root = git(cwd, ['rev-parse', '--show-toplevel']);
      if (root) {
        cwd = root;
        inGit = true;
      }
    }

    let prompt;
    if (role === 'audit') {
      const wantsUncommitted = opts.uncommitted || (!opts.base && !rawUserPrompt.trim());
      if ((wantsUncommitted || opts.base) && !inGit) {
        throw new Error('Run git diff audit from inside the intended Git working tree (or pass --msg / stdin for a non-git audit).');
      }
      let target;
      if (opts.base) {
        const baseCommit = resolveBaseCommit(cwd, opts.base);
        const mergeBase = git(cwd, ['merge-base', 'HEAD', baseCommit]);
        if (!mergeBase) throw new Error(`No common merge-base between HEAD and ${opts.base}.`);
        target = `Inspect the git diff against merge-base commit ${mergeBase} (\`git diff ${mergeBase}\`) and relevant surrounding code in this repository.`;
      } else if (wantsUncommitted) {
        target = 'Inspect all staged, unstaged, and untracked changes (`git status` and `git diff`) and relevant surrounding code in this repository.';
      } else {
        target = 'Inspect the code/design described in the user request below.';
      }
      const extra = rawUserPrompt.trim() ? validatePrompt(rawUserPrompt) : '';
      prompt = buildAuditPrompt({ target, extraPrompt: extra });
    } else {
      prompt = validatePrompt(rawUserPrompt);
    }

    let sessionId = null;
    if (opts.session) {
      sessionId = opts.session;
    } else if (opts.resume) {
      sessionId = loadSessionId(role, cwd);
      if (!sessionId) throw new Error(`No previous codex-${role} session found for ${cwd}. Run without --resume first.`);
    }

    const skipGitCheck = role === 'ops' || !inGit;
    const codexArgs = buildCodexArgs({ role, profile, opts, sessionId, skipGitCheck });
    let sessionSaved = false;
    const onThreadStarted = profile.ephemeral ? undefined : (threadId) => {
      sessionSaved = saveSessionId(role, cwd, threadId);
    };
    const result = await runCodex(cwd, codexArgs, prompt, profile.timeoutMs, onThreadStarted);

    if (role === 'audit') {
      console.log(formatAuditReport(result.text, { raw: opts.raw }));
    } else {
      const out = [result.text.trimEnd()];
      if (role === 'dev' && inGit && !opts.worktree) {
        try {
          const status = git(cwd, ['status', '--short']);
          if (status) out.push('', '---', 'Workspace changes:', '```', status, '```');
        } catch {
          // The status footer is optional.
        }
      }
      if (result.threadId) {
        const resumeFlag = sessionSaved ? '--resume' : `--session ${result.threadId}`;
        out.push('', `_codex-${role} session: \`${result.threadId}\` (use \`${resumeFlag}\` to continue)_`);
      }
      console.log(out.join('\n'));
    }
  } catch (error) {
    console.error(`codex-${role}: ${error.message}`);
    process.exitCode = 1;
  }
}
