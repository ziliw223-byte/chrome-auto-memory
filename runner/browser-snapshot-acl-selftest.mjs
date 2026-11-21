import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readBrowserSnapshot, writeBrowserSnapshot } from './browser-session-state.mjs';
import { windowsSnapshotPermissions } from './windows-snapshot-acl.mjs';

const windows = process.platform === 'win32';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-snapshot-acl-'));
const legacy = path.join(root, 'runner', 'tmp', 'account-session-v1');
const dir = windows ? path.join(root, 'runner', 'tmp', 'account-session-win-v1') : legacy;
const key = 'a'.repeat(64), other = 'b'.repeat(64);
const file = path.join(dir, key + '.json');
const snapshot = { key, fixture: true };

function grantWindowsEveryoneRead(target) {
  const command = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
$name = [Console]::In.ReadToEnd()
$acl = Get-Acl -LiteralPath $name
$sid = [Security.Principal.SecurityIdentifier]::new('S-1-1-0')
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'Read', 'Allow'))
Set-Acl -LiteralPath $name -AclObject $acl
`;
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], {
    input: target, encoding: 'utf8', windowsHide: true, timeout: 5000,
  });
  assert.equal(result.status, 0, 'isolated ACL fixture');
}

try {
  writeBrowserSnapshot(root, key, snapshot);
  assert.deepEqual(readBrowserSnapshot(root, key), snapshot);
  assert.throws(() => readBrowserSnapshot(root, other), { code: 'ENOENT' });
  if (windows) {
    const legacyFile = path.join(legacy, other + '.json');
    const temp = legacyFile + '.tmp';
    windowsSnapshotPermissions({ operation: 'prepare', directory: legacy, file: legacyFile, temp });
    fs.writeFileSync(temp, JSON.stringify({ key: other, fixture: true }), { flag: 'r+' });
    fs.renameSync(temp, legacyFile);
    assert.deepEqual(readBrowserSnapshot(root, other), { key: other, fixture: true });
    grantWindowsEveryoneRead(legacy);
    assert.throws(() => readBrowserSnapshot(root, other), /snapshot-file-unsafe/);
    assert(fs.existsSync(legacyFile));
    grantWindowsEveryoneRead(file);
    assert.throws(() => readBrowserSnapshot(root, key), /snapshot-file-unsafe/);
    assert.throws(() => writeBrowserSnapshot(root, key, { key, fixture: false }), /snapshot-file-unsafe/);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).fixture, true);
    grantWindowsEveryoneRead(dir);
    assert.throws(() => writeBrowserSnapshot(root, other, { key: other }), /snapshot-file-unsafe/);
    assert(!fs.existsSync(path.join(dir, other + '.json')));
    fs.renameSync(dir, dir + '-fixture');
    fs.symlinkSync(dir + '-fixture', dir, 'junction');
    assert.throws(() => readBrowserSnapshot(root, key), /snapshot-file-unsafe/);
  } else {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.chmodSync(file, 0o644);
    assert.throws(() => readBrowserSnapshot(root, key), /snapshot-file-unsafe/);
    fs.renameSync(file, file + '.fixture');
    fs.symlinkSync(file + '.fixture', file);
    assert.throws(() => readBrowserSnapshot(root, key), /snapshot-file-unsafe/);
  }
  console.log('browser-snapshot-acl: passed synthetic round-trip and unsafe permission rejection');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
