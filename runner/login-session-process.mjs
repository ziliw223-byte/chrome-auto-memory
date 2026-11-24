// Authentication ownership uses a complete fresh inventory, never the UI lamp cache.
import { spawn } from 'node:child_process';
import path from 'node:path';

const WINDOWS_SCAN = "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);try{$rows=@(Get-CimInstance Win32_Process -Filter \"Name = 'chrome.exe'\" -ErrorAction Stop | ForEach-Object {[pscustomobject]@{pid=$_.ProcessId;name=$_.Name;commandLine=$_.CommandLine}});ConvertTo-Json -InputObject $rows -Compress}catch{ConvertTo-Json -InputObject ([pscustomobject]@{scanFailed=$true;category=[int]$_.CategoryInfo.Category;hresult=[int]$_.Exception.HResult}) -Compress}";

function flagValues(command, name) {
  // Windows can quote the entire --flag=value argument, or just its value.
  const re = new RegExp('(?:^|\\s)(?:"--' + name + '=([^"\\r\\n]*)"|--' + name + '="([^"\\r\\n]*)"|--' + name + "='([^'\\r\\n]*)'|--" + name + '=([^\\s"\']+))(?=\\s|$)', 'g');
  return [...command.matchAll(re)].map(m => m[1] ?? m[2] ?? m[3] ?? m[4]);
}

function canonicalProfile(value, platform) {
  if (typeof value !== 'string' || !value || /[\r\n\0]/.test(value)) return null;
  if (platform === 'win32') return path.win32.isAbsolute(value) ? path.win32.normalize(value).toLowerCase() : null;
  return path.posix.isAbsolute(value) ? path.posix.normalize(value) : null;
}

export function matchOwnedSessionProcess(rows, { profilePath, port }, platform = process.platform, diagnostic) {
  const expected = canonicalProfile(profilePath, platform);
  if (!expected || !Number.isInteger(port) || port < 1 || port > 65535 || !Array.isArray(rows)) return null;
  const matches = [];
  const counts = { rows:rows.length, unreadable:0, main:0, profile:0, port:0, exact:0 };
  for (const row of rows) {
    if (!row || !Number.isInteger(row.pid) || row.pid < 1 || typeof row.commandLine !== 'string' || !row.commandLine.trim()) {
      counts.unreadable++;
      continue;
    }
    const command = row.commandLine;
    const executable = command.match(/^\s*(?:"([^"]+)"|(\S+))/);
    const binary = platform === 'win32' ? String(row.name || '').toLowerCase() : path.posix.basename(executable?.[1] || executable?.[2] || '');
    // macOS ps prints the bundle executable with literal spaces and no quotes.
    const macChrome = platform === 'darwin' && (
      /^\/.*\/Google Chrome\.app\/Contents\/MacOS\/Google Chrome$/.test(command.trimStart().split(/\s+--/, 1)[0]) ||
      /^\/.*\/Google Chrome\.app\/Contents\/MacOS\/Google Chrome$/.test(executable?.[1] || '')
    );
    if (platform === 'win32' ? binary !== 'chrome.exe' : !macChrome && !/^(?:chrome|google-chrome(?:-stable)?|chromium(?:-browser)?)$/.test(binary)) continue;
    if (/(?:^|\s)"?--type(?:=|\s|")/.test(command)) continue;
    counts.main++;
    const profiles = flagValues(command, 'user-data-dir');
    const ports = flagValues(command, 'remote-debugging-port');
    const profileMatches = profiles.length === 1 && canonicalProfile(profiles[0], platform) === expected;
    const portMatches = ports.length === 1 && /^\d+$/.test(ports[0]) && Number(ports[0]) === port;
    if (profileMatches) counts.profile++;
    if (portMatches) counts.port++;
    if (profileMatches && portMatches) matches.push(row.pid);
  }
  counts.exact = matches.length;
  if (diagnostic) Object.assign(diagnostic, counts, { reason:matches.length === 1 ? 'matched'
    : matches.length > 1 ? 'multiple-matches'
      : counts.profile ? 'profile-found-port-mismatch'
        : counts.port ? 'port-found-profile-mismatch'
          : counts.unreadable ? 'no-match-unreadable-processes'
            : counts.main ? 'no-profile-or-port-match' : 'no-chrome-main-process' });
  return matches.length === 1 ? matches[0] : null;
}

function completeScan(platform, spawnProcess, timeoutMs, diagnostic, { portLookup = false, pid } = {}) {
  return new Promise(resolve => {
    let child, timer, settled = false, output = '';
    const finish = (value, kill = false, details = {}) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (kill) { try { child?.kill(); } catch {} }
      if (diagnostic) Object.assign(diagnostic, details);
      resolve(value);
    };
    try {
      const options = { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] };
      child = portLookup
        ? spawnProcess('netstat.exe', ['-ano', '-p', 'tcp'], options)
        : platform === 'win32'
        ? spawnProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
          Buffer.from(pid ? WINDOWS_SCAN.replace("Name = 'chrome.exe'", "Name = 'chrome.exe' AND ProcessId = " + pid) : WINDOWS_SCAN, 'utf16le').toString('base64')], options)
        : spawnProcess('ps', platform === 'darwin' ? ['-ww', '-eo', 'pid=,args='] : ['-eo', 'pid=,args='], { stdio: ['ignore', 'pipe', 'ignore'] });
      timer = setTimeout(() => finish(null, true, {reason:'scan-timeout'}), timeoutMs);
      child.stdout.setEncoding('utf8'); // Preserve Chinese profile names across byte chunks.
      child.stdout.on('data', chunk => {
        if (settled) return;
        output += chunk;
        if (output.length > 5e6) finish(null, true, {reason:'scan-output-limit'});
      });
      child.on('error', error => finish(null, true, {reason:'scan-spawn-failed',systemCode:error?.code || ''}));
      child.on('close', (code, signal) => finish(code === 0 && !signal ? output : null, false,
        code === 0 && !signal ? {} : {reason:'scan-process-failed',exitCode:code,signal:signal || ''}));
    } catch { finish(null, true, {reason:'scan-spawn-failed'}); }
  });
}

export async function findOwnedSessionProcess(record, { platform = process.platform, spawnProcess = spawn, timeoutMs = 8000, diagnostic, preferListener = false } = {}) {
  if (!record || !canonicalProfile(record.profilePath, platform) || !Number.isInteger(record.port) || record.port < 1 || record.port > 65535 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    if (diagnostic) diagnostic.reason = 'invalid-process-query';
    return null;
  }
  let listenerPid;
  if (platform === 'win32' && preferListener) {
    const portScan = {};
    const output = await completeScan(platform, spawnProcess, 3000, portScan, {portLookup:true});
    const candidates = new Set((output || '').split('\n').flatMap(line => {
      const [, local, , state, pid] = line.trim().split(/\s+/);
      return /^TCP\s/i.test(line.trim()) && state?.toUpperCase() === 'LISTENING' &&
        (local === '127.0.0.1:' + record.port || local === '0.0.0.0:' + record.port) &&
        /^\d+$/.test(pid) && Number.isSafeInteger(Number(pid)) && Number(pid) > 0 ? [Number(pid)] : [];
    }));
    if (candidates.size > 1) {
      if (diagnostic) Object.assign(diagnostic, {reason:'multiple-debug-port-listeners',listenerCount:candidates.size});
      return null;
    }
    [listenerPid] = candidates;
    if (diagnostic) Object.assign(diagnostic, {scanMode:listenerPid ? 'targeted' : 'full-fallback',
      listenerPid:listenerPid || null, ...(!listenerPid && {portLookup:portScan.reason || 'listener-not-found'})});
  }
  const raw = await completeScan(platform, spawnProcess, timeoutMs, diagnostic, {pid:listenerPid});
  if (raw === null) return null; // Timeout, partial output and failed commands cannot prove ownership.
  let rows;
  try {
    if (platform === 'win32') {
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (parsed?.scanFailed === true) {
        if (diagnostic) Object.assign(diagnostic, {reason:'windows-process-query-failed',category:parsed.category,hresult:parsed.hresult});
        return null;
      }
      rows = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
    } else rows = raw.split('\n').flatMap(line => {
      const m = line.match(/^\s*(\d+)\s+(.+)$/);
      return m ? [{ pid: Number(m[1]), commandLine: m[2] }] : [];
    });
  } catch { if (diagnostic) diagnostic.reason = 'scan-invalid-json'; return null; }
  return matchOwnedSessionProcess(listenerPid ? rows.filter(row => row?.pid === listenerPid) : rows, record, platform, diagnostic);
}
