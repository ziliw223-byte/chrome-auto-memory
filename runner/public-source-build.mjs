// Deterministic public-code fingerprint. No configuration JSON, private state or nested tmp/profile
// directories are opened. Call once at process startup; keep the returned value for /api/ping.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const PUBLIC_SOURCE_BUILD_SCOPE = 'public-source-sha256-v1:runner/*.mjs+runner/panel/*.{mjs,html,js}';
export function computePublicSourceBuild(root, { fileSystem = fs } = {}) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('source-build-root-invalid');
  const files = [];
  for (const [folder, extensions] of [['runner', new Set(['.mjs'])], ['runner/panel', new Set(['.mjs', '.html', '.js'])]]) {
    for (const entry of fileSystem.readdirSync(path.join(root, folder), { withFileTypes: true })) {
      if (!entry.isFile() || !extensions.has(path.extname(entry.name))) continue;
      files.push(`${folder}/${entry.name}`);
    }
  }
  files.sort();
  const hash = createHash('sha256').update(PUBLIC_SOURCE_BUILD_SCOPE);
  for (const relative of files) {
    const name = Buffer.from(relative, 'utf8');
    const bytes = fileSystem.readFileSync(path.join(root, relative));
    hash.update(`${name.length}:`).update(name).update(`${bytes.length}:`).update(bytes);
  }
  return Object.freeze({ build: hash.digest('hex').slice(0, 16), buildScope: PUBLIC_SOURCE_BUILD_SCOPE, buildFiles: files.length });
}
