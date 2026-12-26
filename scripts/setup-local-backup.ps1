param(
    [string]$BackupDirectory = "C:\ConstructionERP-Backups",
    [int]$RetentionDays = 30,
    [ValidateSet("Daily", "Weekly")]
    [string]$Schedule = "Daily",
    [string]$TaskName = "Construction ERP Local Encrypted Backup",
    [switch]$Install
)

$ErrorActionPreference = "Stop"

$projectDirectory = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpm) { throw "pnpm is required on PATH" }

if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    throw "PostgreSQL client 17 (pg_dump) is required on PATH"
}

$pnpmCmd = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if (-not $pnpmCmd) { throw "pnpm.cmd is required on PATH" }
$pnpmPath = $pnpmCmd.Source
$command = "`$env:LOCAL_BACKUP_DIR='$BackupDirectory'; `$env:LOCAL_BACKUP_RETENTION_DAYS='$RetentionDays'; Set-Location '$projectDirectory'; & '$pnpmPath' run backup:local"

$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -Command `"$command`"" `
    -WorkingDirectory $projectDirectory

if ($Schedule -eq "Daily") {
    $trigger = New-ScheduledTaskTrigger -Daily -At "02:00"
} else {
    $trigger = New-ScheduledTaskTrigger -Weekly -WeeksInterval 1 -DaysOfWeek Sunday -At "02:00"
}

$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2)

$principal = New-ScheduledTaskPrincipal `
    -UserId $env:USERNAME `
    -LogonType S4U `
    -RunLevel Highest

if (-not $Install) {
    Write-Host "PREVIEW ONLY - no backup or Task Scheduler entry was created." -ForegroundColor Yellow
    Write-Host "Task: $TaskName"
    Write-Host "Schedule: $Schedule at 02:00"
    Write-Host "Backup directory: $BackupDirectory"
    Write-Host "Retention: $RetentionDays days"
    Write-Host "Project: $projectDirectory"
    Write-Host "Install with: .\scripts\setup-local-backup.ps1 -Install"
    return
}

if (-not (Test-Path $BackupDirectory)) {
    New-Item -ItemType Directory -Path $BackupDirectory -Force | Out-Null
}

$task = Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal `
    -Description "Creates an encrypted local database and document backup for Construction ERP." `
    -Force

Enable-ScheduledTask -TaskName $TaskName | Out-Null
$task = Get-ScheduledTask -TaskName $TaskName

Write-Host "Scheduled task '$TaskName' configured for $Schedule at 02:00." -ForegroundColor Green
Write-Host "Scheduled task state: $($task.State)"
Write-Host "Local backup directory: $BackupDirectory"
