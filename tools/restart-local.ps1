$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$nodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) { throw 'Node.js 20+ is required on PATH.' }
$port = 8787
$dataset = Join-Path $projectRoot 'data\simulation-groups.json'

if (-not (Test-Path -LiteralPath $dataset)) { throw "Local dataset not found: $dataset" }

$existing = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique
foreach ($processId in $existing) {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $processId" -ErrorAction SilentlyContinue
  if ($process -and $process.CommandLine -like '*neepu-duty-server*server.mjs*') {
    Stop-Process -Id $processId -Force
  } else {
    throw "Port $port belongs to another process (PID $processId); refusing to stop it."
  }
}

$env:DATA_FILE = $dataset
$env:HOST = '127.0.0.1'
$previewPassword = [guid]::NewGuid().ToString('N')
$env:ADMIN_PASSWORD = $previewPassword
$env:PORT = [string]$port
Start-Process -FilePath $nodeExe -ArgumentList 'server.mjs' -WorkingDirectory $projectRoot -WindowStyle Hidden

$ready = $false
for ($attempt = 0; $attempt -lt 40; $attempt++) {
  Start-Sleep -Milliseconds 250
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2
    if ($health.ok) { $ready = $true; break }
  } catch { }
}
if (-not $ready) { throw "Local service did not start on port $port." }

$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$null = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/admin/login" -Method Post -ContentType 'application/json' -Body (@{ password = $previewPassword } | ConvertTo-Json -Compress) -WebSession $session
$info = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/admin/info" -WebSession $session
[pscustomobject]@{
  url = "http://127.0.0.1:$port"
  memberCount = $info.memberCount
  membersWithCourses = @($info.members | Where-Object { $_.courseCount -gt 0 }).Count
  courseRecords = ($info.members | Measure-Object -Property courseCount -Sum).Sum
  departments = ($info.members | Group-Object dept | ForEach-Object { "$($_.Name):$($_.Count)" }) -join ', '
} | ConvertTo-Json -Depth 3
