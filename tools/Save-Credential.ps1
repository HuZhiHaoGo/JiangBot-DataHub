param([Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_-]{1,64}$')][string]$Id)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
# 企业包只在打包机上由发布人运行。普通本机包由实际运行用户执行。密码不回显。
$folder = Join-Path $env:LOCALAPPDATA 'JiangBot\DataHub'
[void][IO.Directory]::CreateDirectory($folder)
$secret = Read-Host 'SQL Server password' -AsSecureString
if ($secret.Length -eq 0) { throw 'Empty password' }
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $plain = New-Object byte[] ($secret.Length * 2)
    [Runtime.InteropServices.Marshal]::Copy($ptr, $plain, 0, $plain.Length)
    $cipher = [Security.Cryptography.ProtectedData]::Protect($plain, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes((Join-Path $folder ($Id + '.secret')), $cipher)
} finally {
    if ($plain) { [Array]::Clear($plain, 0, $plain.Length) }
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secret.Dispose()
}
