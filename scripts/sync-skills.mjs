import { copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targets = [
  { skill: 'codex-audit', files: ['scripts/bridge.mjs', 'config/profiles.json', 'config/audit.schema.json'] },
  { skill: 'codex-dev', files: ['scripts/bridge.mjs', 'config/profiles.json'] },
  { skill: 'codex-ops', files: ['scripts/bridge.mjs', 'config/profiles.json'] },
];

for (const { skill, files } of targets) {
  const destDir = join(root, 'skills', skill, 'scripts');
  for (const rel of files) {
    const src = join(root, rel);
    const dest = join(destDir, rel.split('/').pop());
    copyFileSync(src, dest);
  }
}
console.log('Synced self-contained runtime files into skills/*/scripts/.');
