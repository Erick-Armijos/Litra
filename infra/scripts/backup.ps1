param(
  [string]$BackupRoot = ".\data\backups",
  [int]$RetentionDays = 14,
  [string]$DbContainer = "infra-mysql-1",
  [string]$DbName = "litra"
)

$ErrorActionPreference = "Stop"
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$Target = Join-Path $BackupRoot $Stamp
New-Item -ItemType Directory -Path $Target -Force | Out-Null

# Dump MySQL database inside Docker container (single transaction, consistent snapshot)
$DumpFile = Join-Path $Target "litra.sql"
docker exec $DbContainer sh -c "mysqldump --single-transaction --routines --triggers -u root -p`"$env:MYSQL_ROOT_PASSWORD`" $DbName" | Out-File -FilePath $DumpFile -Encoding utf8

# Copy local audio recordings and uploaded client documents
if (Test-Path ".\data\audio") {
  Copy-Item ".\data\audio" (Join-Path $Target "audio") -Recurse -Force
}
if (Test-Path ".\data\uploads") {
  Copy-Item ".\data\uploads" (Join-Path $Target "uploads") -Recurse -Force
}

# Remove backups older than retention window
$Cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -Path $BackupRoot -Directory | Where-Object { $_.CreationTime -lt $Cutoff } | Remove-Item -Recurse -Force

Write-Host "Litra backup completed: $Target"
