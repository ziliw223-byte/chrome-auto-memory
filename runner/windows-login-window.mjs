// Keep the Chrome processes isolated. Only their visible Windows surfaces share a tab strip.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const hosts = new Map();
const source = fileURLToPath(new URL('./windows-login-window.cs', import.meta.url));
export function groupLoginWindow(account, bid, platform, pid) {
  if (process.platform !== 'win32' || !['A','B','C'].includes(account) ||
      !/^(?:bid|nbid)-[1-9]\d*$/.test(bid) || !/^\p{L}+$/u.test(platform) ||
      !Number.isSafeInteger(pid) || pid <= 0) return;
  const key = account + '-' + bid;
  let child = hosts.get(key);
  if (!child || !child.stdin.writable) {
    const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const command = "Add-Type -Path $env:YIFEN_WINDOW_SOURCE -ReferencedAssemblies System.Windows.Forms,System.Drawing; [LoginWorkspace]::Run($env:YIFEN_WINDOW_TITLE)";
    child = spawn(exe,['-NoProfile','-NonInteractive','-STA','-Command',command],{
      windowsHide:true,stdio:['pipe','ignore','inherit'],
      env:{...process.env,YIFEN_WINDOW_SOURCE:source,YIFEN_WINDOW_TITLE:'平台登录 · '+bid}
    });
    hosts.set(key,child);
    const remove = ()=>{if(hosts.get(key)===child) hosts.delete(key);};
    child.on('error',remove); child.on('exit',remove); child.stdin.on('error',remove);
  }
  // ASCII wire format works with both OEM and UTF-8 PowerShell consoles.
  child.stdin.write(pid+' '+Buffer.from(platform).toString('base64')+'\n');
}
