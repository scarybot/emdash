import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it.each([
  [undefined, 'electron packages'],
  ['ELECTRON_EXEC_PATH', 'packages'],
  ['ELECTRON_SKIP_BINARY_DOWNLOAD', 'packages'],
] as const)('prepares desktop dev with override %s', (key, expected) => {
  const root = mkdtempSync(join(tmpdir(), 'emdash-prepare-dev-'));
  try {
    const scripts = join(root, 'apps/emdash-desktop/scripts');
    const entry = join(scripts, 'prepare-dev.mjs');
    mkdirSync(scripts, { recursive: true });
    copyFileSync(new URL('./prepare-dev.mjs', import.meta.url), entry);
    mkdirSync(join(root, 'node_modules/electron'), { recursive: true });
    writeFileSync(
      join(root, 'node_modules/electron/index.js'),
      "process.stdout.write('electron ')"
    );
    mkdirSync(join(root, 'tooling/scripts'), { recursive: true });
    writeFileSync(
      join(root, 'tooling/scripts/ensure-packages-built.mjs'),
      "process.stdout.write('packages'); process.exit(0)"
    );
    const env = { ...process.env };
    delete env.ELECTRON_EXEC_PATH;
    delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
    if (key) env[key] = '1';
    expect(execFileSync(process.execPath, [entry], { encoding: 'utf8', env })).toBe(expected);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
