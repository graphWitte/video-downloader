# Удаляет загрузчик. Скачанные видео остаются. Расширение уберите в браузере вручную.
$name = 'com.local.video_downloader'
foreach ($root in 'HKCU:\Software\Google\Chrome', 'HKCU:\Software\Microsoft\Edge') {
    Remove-Item "$root\NativeMessagingHosts\$name" -ErrorAction SilentlyContinue
}
Remove-Item (Join-Path $env:USERPROFILE 'VideoDownloader') -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Удалено.'
