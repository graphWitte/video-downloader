param([string]$Current)
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
# Невидимое окно поверх браузера, чтобы выбор папки не спрятался за ним
$owner = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen' }
$owner.Show()
$owner.Activate()
$dialog = New-Object Windows.Forms.FolderBrowserDialog -Property @{ Description = 'Куда сохранять скачанное?'; SelectedPath = $Current }
if ($dialog.ShowDialog($owner) -eq 'OK') { [Console]::Write($dialog.SelectedPath) }
$owner.Close()
