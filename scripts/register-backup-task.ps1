<#
.SYNOPSIS
  Registers a Windows Task Scheduler job for daily consistent staging backups of Hinex.

.DESCRIPTION
  Condition 3C compliance:
  - Runs daily at -DailyAt (default 02:00 local time).
  - Enables -StartWhenAvailable so if the machine was powered off at the scheduled time,
    Windows Task Scheduler launches the backup script as soon as the machine boots back up.
  - On startup, backup-hinex-staging.mjs runs checkMissedRuns() to record MISSED_RUN_DETECTED
    (without fabricating a FAILED entry while powered off) and executes a catch-up backup.

  NOTE: Do NOT run this script until .env.local contains valid staging DATABASE_URL,
  SUPABASE_URL, and SUPABASE_SERVICE_ROLE_KEY.
#>
[CmdletBinding()]
param(
  [string]$TaskName = "Hinex-Staging-Daily-Backup",
  [string]$DailyAt = "02:00",
  [string]$WorkingDirectory = "E:\Ai\code\hinex-local",
  [string]$ScriptPath = "E:\Ai\code\hinex-local\scripts\backup-hinex-staging.mjs",
  [string]$NodeExecutable = "node",
  [string]$TaskUser = "$env:USERDOMAIN\$env:USERNAME",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $ScriptPath)) {
  throw "Backup script not found at: $ScriptPath"
}

$action = New-ScheduledTaskAction `
  -Execute $NodeExecutable `
  -Argument "`"$ScriptPath`"" `
  -WorkingDirectory $WorkingDirectory

$trigger = New-ScheduledTaskTrigger -Daily -At $DailyAt

# Condition 3C: StartWhenAvailable ensures missed runs while PC was off are launched on boot.
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2) `
  -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
  -UserId $TaskUser `
  -LogonType Interactive `
  -RunLevel Limited

if ($DryRun) {
  Write-Host "DRY RUN: Would register Scheduled Task '$TaskName'"
  Write-Host "  Account          : $TaskUser"
  Write-Host "  Schedule         : Daily at $DailyAt"
  Write-Host "  StartWhenAvailable: True"
  Write-Host "  WorkingDirectory : $WorkingDirectory"
  Write-Host "  Command          : $NodeExecutable `"$ScriptPath`""
  exit 0
}

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Principal $principal `
  -Description "Daily consistent PostgreSQL + Supabase Storage staging backup for Hinex (14-day retention, StartWhenAvailable catch-up)." `
  -Force | Out-Null

Write-Host "Registered Scheduled Task '$TaskName' for user '$TaskUser' (Daily at $DailyAt, StartWhenAvailable=True)."
