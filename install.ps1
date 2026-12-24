# Ставит «Скачать видео» в папку пользователя. Права администратора не нужны.
param(
    [string]$Dir = (Join-Path $env:USERPROFILE 'VideoDownloader'),
    [string[]]$Roots = @('HKCU:\Software\Google\Chrome', 'HKCU:\Software\Microsoft\Edge'), # Opera читает ветку Chrome
    [switch]$Own,   # скачать свои Node.js и ffmpeg, даже если они уже есть на компьютере
    [switch]$Quiet  # не открывать папку и не трогать буфер обмена
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$name = 'com.local.video_downloader'
$hostDir = Join-Path $Dir 'host'
$utf8 = New-Object Text.UTF8Encoding $false

$tools = @(
    @{ Title = 'yt-dlp'; File = 'yt-dlp.exe'; Size = 23; SumName = 'yt-dlp.exe'
        Url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
        Sums = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS' }
    @{ Title = 'Node.js'; File = 'node.exe'; Size = 83; SumName = 'win-x64/node.exe'
        Url = 'https://nodejs.org/dist/latest-v22.x/win-x64/node.exe'
        Sums = 'https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt' }
    @{ Title = 'ffmpeg'; File = 'ffmpeg.exe'; Size = 114; SumName = 'ffmpeg-release-essentials.zip'
        Url = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
        Sums = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.sha256' }
)

function Test-Tool($file) {
    try {
        if ($file -like '*node.exe') {
            if ($file -match '[^\x20-\x7e]|%') { return $false } # такой путь ненадёжен в host.bat
            return (& $file --version) -match '^v(\d+)\.' -and [int]$Matches[1] -ge 22
        }
        if (-not (Test-Path (Join-Path (Split-Path $file) 'ffprobe.exe'))) { return $false }
        $first = & $file -version | Select-Object -First 1
        if ($first -match '^ffmpeg version n?(\d+)\.') { return [int]$Matches[1] -ge 5 }
        return $first -match '^ffmpeg version (N-|\d{4}-)'
    } catch { return $false } # файл есть, но не запускается
}

function Find-Tool($tool) {
    $mine = Join-Path $hostDir $tool.File
    if (Test-Path $mine) { return $mine }
    if ($Own -or $tool.File -eq 'yt-dlp.exe') { return } # yt-dlp всегда свой, чтобы работала кнопка «Обновить»
    # Постоянные места раньше PATH: путь с номером версии исчезнет при обновлении
    $places = @("$env:LOCALAPPDATA\Microsoft\WinGet\Links", "$env:ProgramFiles\nodejs", "$env:ProgramFiles\ffmpeg\bin", 'C:\ffmpeg\bin')
    foreach ($scope in 'Process', 'User', 'Machine') { $places += "$([Environment]::GetEnvironmentVariable('PATH', $scope))".Split(';') }
    foreach ($place in $places | Where-Object { $_ } | Select-Object -Unique) {
        $file = [Environment]::ExpandEnvironmentVariables($place.Trim().Trim('"')).TrimEnd('\') + '\' + $tool.File
        if ([IO.File]::Exists($file) -and (Test-Tool $file)) { return $file }
    }
}

function Get-Tool($tool) {
    $target = Join-Path $hostDir $tool.File
    $tmp = "$target.download"
    $web = New-Object Net.WebClient
    try {
        $web.Headers['User-Agent'] = 'VideoDownloaderSetup'
        $sums = $web.DownloadString($tool.Sums)
        $sum = if ($sums.Trim() -match '^[0-9a-fA-F]{64}$') { $sums.Trim() }
            elseif ($sums -match "(?m)^([0-9a-fA-F]{64})\s+\*?$([regex]::Escape($tool.SumName))\s*$") { $Matches[1] }
        $web.Headers['User-Agent'] = 'VideoDownloaderSetup'
        $task = $web.DownloadFileTaskAsync($tool.Url, $tmp)
        while (-not $task.IsCompleted) {
            Start-Sleep -Milliseconds 300
            $mb = if ([IO.File]::Exists($tmp)) { [int]((New-Object IO.FileInfo $tmp).Length / 1MB) } else { 0 }
            Write-Host -NoNewline "$([char]13)  Скачиваю $($tool.Title): $mb из примерно $($tool.Size) МБ   "
        }
        if ($task.IsFaulted) { throw $task.Exception.GetBaseException() }
        if (-not $sum -or (Get-FileHash $tmp -Algorithm SHA256).Hash -ne $sum) {
            throw "Контрольная сумма $($tool.Title) не совпала. Файл удалён, установка остановлена."
        }
        if ($tool.Url -like '*.zip') {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $zip = [IO.Compression.ZipFile]::OpenRead($tmp)
            try {
                foreach ($exe in 'ffprobe.exe', 'ffmpeg.exe') { # ffmpeg последним: по нему видно, что всё распаковано
                    $entry = $zip.Entries | Where-Object { $_.FullName -like "*bin/$exe" } | Select-Object -First 1
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $hostDir $exe), $true)
                }
            } finally { $zip.Dispose() }
        }
        else { Move-Item $tmp $target -Force }
        Write-Host "$([char]13)  $($tool.Title): скачан и проверен                         "
    } finally {
        $web.Dispose()
        if (Test-Path $tmp) { Remove-Item $tmp -Force }
    }
    return $target
}

try {
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'Нужна 64-разрядная Windows.' }
    Write-Host "Скачать видео$([Environment]::NewLine)"
    $update = Test-Path "$Dir\extension\manifest.json"
    New-Item -ItemType Directory -Force $hostDir | Out-Null

    $paths = @{}
    foreach ($tool in $tools) {
        $found = Find-Tool $tool
        if ($found) { Write-Host "  $($tool.Title): уже есть" } else { $found = Get-Tool $tool }
        $paths[$tool.File] = $found
    }

    if ($PSScriptRoot.TrimEnd('\') -ne $Dir.TrimEnd('\')) {
        Copy-Item "$PSScriptRoot\extension", "$PSScriptRoot\host" $Dir -Recurse -Force
        Copy-Item "$PSScriptRoot\uninstall.ps1" $Dir -Force
    }

    # При обновлении сохраняем выбранную папку
    $downloads = try { (Get-Content "$hostDir\config.json" -Raw -Encoding UTF8 | ConvertFrom-Json).downloads } catch { }
    if (-not $downloads) {
        $shell = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'
        $downloads = $shell.'{374DE290-123F-4565-9164-39C4925E467B}'
        $downloads = if ($downloads) { [Environment]::ExpandEnvironmentVariables($downloads) } else { Join-Path $env:USERPROFILE 'Downloads' }
    }
    $config = @{ ytdlp = $paths['yt-dlp.exe']; ffmpeg = $paths['ffmpeg.exe']; downloads = $downloads } | ConvertTo-Json
    [IO.File]::WriteAllText("$hostDir\config.json", $config, $utf8)

    # Свой Node.js указываем через %~dp0: имя пользователя может быть на кириллице
    $node = $paths['node.exe']
    if ($node -eq (Join-Path $hostDir 'node.exe')) { $node = '%~dp0node.exe' }
    [IO.File]::WriteAllLines("$hostDir\host.bat", [string[]]@(
        '@echo off', "set ""NODE=$node""", 'if not exist "%NODE%" set "NODE=node.exe"', '"%NODE%" "%~dp0host.js"'), $utf8)

    $id = (Get-Content "$hostDir\extension-id.txt" -Raw).Trim()
    $manifest = @{
        name = $name; description = 'Video downloader'; path = "$hostDir\host.bat"
        type = 'stdio'; allowed_origins = @("chrome-extension://$id/")
    } | ConvertTo-Json
    [IO.File]::WriteAllText("$hostDir\$name.json", $manifest, $utf8)
    foreach ($root in $Roots) {
        $key = "$root\NativeMessagingHosts\$name"
        New-Item $key -Force | Out-Null
        Set-Item $key "$hostDir\$name.json"
    }

    $extension = Join-Path $Dir 'extension'
    Write-Host "$([Environment]::NewLine)Программа установлена. Остался браузер:$([Environment]::NewLine)"
    Write-Host '1. Откройте в адресной строке chrome://extensions'
    Write-Host '   (в Edge edge://extensions, в Opera opera://extensions)'
    if ($update) { Write-Host '2. Нажмите стрелку обновления на карточке «Скачать видео» и обновите открытые вкладки.' }
    else {
        Write-Host '2. Включите «Режим разработчика».'
        Write-Host '3. Нажмите «Загрузить распакованное» и выберите папку:'
    }
    Write-Host "   $extension" -ForegroundColor Green
    if (-not $Quiet) {
        try { Set-Clipboard $extension; Write-Host '   Путь уже скопирован, его можно вставить через Ctrl+V.' } catch { }
        Start-Process explorer.exe "/select,""$extension"""
    }
    Write-Host "$([Environment]::NewLine)Скачанный архив можно удалить, а папку VideoDownloader не удаляйте."
} catch {
    Write-Host "$([Environment]::NewLine)Не получилось установить: $($_.Exception.Message)" -ForegroundColor Red
    if ($_.Exception -is [Net.WebException]) { Write-Host 'Проверьте интернет и запустите ещё раз.' }
    elseif ($_.Exception -is [IO.IOException]) { Write-Host 'Закройте браузер и запустите ещё раз.' }
    exit 1
}
