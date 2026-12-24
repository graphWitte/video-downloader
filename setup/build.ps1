# Builds the installer: build.ps1 -Out <exe> [-Test]
param([Parameter(Mandatory)][string]$Out, [switch]$Test)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$ico = Join-Path $PSScriptRoot 'app.ico'

# ICO container around the existing PNG icons
$pngs = 16, 48, 128 | ForEach-Object { , [IO.File]::ReadAllBytes("$root\extension\icon$_.png") }
$ms = New-Object IO.MemoryStream; $w = New-Object IO.BinaryWriter $ms
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]3)
$offset = 6 + 16 * 3; $i = 0
foreach ($s in 16, 48, 128) {
    $w.Write([byte]$s); $w.Write([byte]$s); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$offset); $offset += $pngs[$i].Length; $i++
}
foreach ($p in $pngs) { $w.Write([byte[]]$p) }
[IO.File]::WriteAllBytes($ico, $ms.ToArray())

$cscArgs = @('/nologo', '/target:winexe', '/platform:x64', '/optimize', '/codepage:65001', "/out:$Out",
    "/win32manifest:$PSScriptRoot\app.manifest", "/win32icon:$ico",
    '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll', '/r:System.Web.Extensions.dll')
if ($Test) { $cscArgs += '/define:TEST' }
foreach ($d in 'extension', 'host') {
    foreach ($f in Get-ChildItem "$root\$d" -File) { $cscArgs += "/resource:$($f.FullName),$d/$($f.Name)" }
}
$cscArgs += "$PSScriptRoot\Setup.cs"
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" $cscArgs
if ($LASTEXITCODE) { throw 'Build failed' }
