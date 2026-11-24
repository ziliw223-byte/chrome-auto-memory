import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Windows stat mode bits describe writability, not the effective NTFS DACL.
// Arguments travel over stdin and the subprocess never reads snapshot bytes.
const permissionsScript = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.Encoding]::UTF8

function Get-Attributes([string] $name) {
    try { return [IO.File]::GetAttributes($name) }
    catch [IO.FileNotFoundException] { return $null }
    catch [IO.DirectoryNotFoundException] { return $null }
}

function Assert-PrivateAcl([string] $name, [bool] $directory) {
    $attributes = Get-Attributes $name
    if ($null -eq $attributes -or ($attributes -band [IO.FileAttributes]::ReparsePoint) -or
        [bool]($attributes -band [IO.FileAttributes]::Directory) -ne $directory) { throw 'unsafe-type' }
    $sections = [Security.AccessControl.AccessControlSections]::Access -bor [Security.AccessControl.AccessControlSections]::Owner
    if ($directory) { $acl = [IO.Directory]::GetAccessControl($name, $sections) }
    else { $acl = [IO.File]::GetAccessControl($name, $sections) }
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $owner.Value) { throw 'unsafe-owner' }
    if ($directory -and !$acl.AreAccessRulesProtected) { throw 'unsafe-inheritance' }
    $allows = 0
    foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow) {
            if ($rule.IdentityReference.Value -ne $owner.Value) { throw 'unsafe-other-access' }
            $allows++
        }
    }
    if ($allows -eq 0) { throw 'unsafe-missing-owner-access' }
}

$stage = 'request'
try {
    $request = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $stage = 'directory'
    if ($request.operation -eq 'prepare' -and $null -eq (Get-Attributes $request.directory)) {
        $acl = [Security.AccessControl.DirectorySecurity]::new()
        $acl.SetOwner($owner)
        $acl.SetAccessRuleProtection($true, $false)
        $inherit = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
        $rule = [Security.AccessControl.FileSystemAccessRule]::new($owner, 'FullControl', $inherit, 'None', 'Allow')
        $acl.AddAccessRule($rule)
        [void][IO.Directory]::CreateDirectory($request.directory, $acl)
    }
    if ($request.operation -eq 'read' -and $null -eq (Get-Attributes $request.file)) {
        [Console]::Write('missing')
        exit 0
    }
    Assert-PrivateAcl $request.directory $true
    $stage = 'existing-file'
    if ($request.operation -eq 'read' -or $null -ne (Get-Attributes $request.file)) {
        Assert-PrivateAcl $request.file $false
    }
    if ($request.operation -eq 'prepare') {
        $stage = 'temporary-file'
        $acl = [Security.AccessControl.FileSecurity]::new()
        $acl.SetOwner($owner)
        $acl.SetAccessRuleProtection($true, $false)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($owner, 'FullControl', 'Allow'))
        $handle = [IO.FileStream]::new($request.temp, 'CreateNew', 'FullControl', 'None', 4096, 'None', $acl)
        $handle.Dispose()
        Assert-PrivateAcl $request.temp $false
    }
    [Console]::Write('ok')
} catch {
    $reason = $_.Exception.Message
    if ($reason -notmatch '^unsafe-(type|owner|inheritance|other-access|missing-owner-access)$') {
        $reason = if ($_.Exception -is [UnauthorizedAccessException]) { 'access-denied' } else { 'check-failed' }
    }
    [Console]::Write($stage + ':' + $reason)
    exit 1
}
`;

const encoded = Buffer.from(permissionsScript, 'utf16le').toString('base64');

export function windowsSnapshotPermissions(request, { run = spawnSync } = {}) {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = run(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    input: JSON.stringify(request), encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  if (result.status === 0 && result.stdout === 'ok') return true;
  if (result.status === 0 && result.stdout === 'missing') return false;
  if (result.error?.code === 'ETIMEDOUT') throw Error('snapshot-permissions-timeout');
  if (result.error) throw Error('snapshot-permissions-unavailable');
  const detail = /^(request|directory|existing-file|temporary-file):(unsafe-(?:type|owner|inheritance|other-access|missing-owner-access)|access-denied|check-failed)$/.exec(result.stdout || '');
  if (detail?.[2].startsWith('unsafe-')) throw Error('snapshot-file-unsafe:' + detail[0]);
  throw Error('snapshot-permissions-unavailable' + (detail ? ':' + detail[0] : ''));
}
