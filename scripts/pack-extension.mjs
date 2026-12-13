// Zips extension/ into dist-extension/WitanimeQueue-Extension-<version>.zip
// Uses PowerShell Compress-Archive on Windows, `zip` elsewhere. No npm deps.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extDir = path.join(root, 'extension');
const outDir = path.join(root, 'dist-extension');

if (!existsSync(path.join(extDir, 'manifest.json'))) {
  console.error('extension/manifest.json missing');
  process.exit(1);
}

const { version } = JSON.parse(readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
const zipPath = path.join(outDir, `WitanimeQueue-Extension-${version}.zip`);

mkdirSync(outDir, { recursive: true });
if (existsSync(zipPath)) rmSync(zipPath);

if (process.platform === 'win32') {
  execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -Path '${extDir}\\*' -DestinationPath '${zipPath}' -Force`],
    { stdio: 'inherit' }
  );
} else {
  execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: extDir, stdio: 'inherit' });
}

console.log(`built ${zipPath}`);
