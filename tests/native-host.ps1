$ErrorActionPreference = 'Stop'
$exePath = Join-Path $PSScriptRoot '../release/windows/里程票价查询.exe'
if (!(Test-Path -LiteralPath $exePath)) {
  $candidate = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot '../release/windows') -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '-setup' } | Select-Object -First 1
  if (!$candidate) { throw "Native executable not found: $exePath" }
  $exePath = $candidate.FullName
}
$userData = Join-Path $PSScriptRoot '../build/qa-native-final'
New-Item -ItemType Directory -Force -Path $userData | Out-Null
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=47942 --force-renderer-accessibility'
$env:WEBVIEW2_USER_DATA_FOLDER = $userData
$p = Start-Process -FilePath $exePath -PassThru
try {
  Write-Output ('APP_PID=' + $p.Id)
  [Console]::Out.Flush()
  [Console]::ReadLine() | Out-Null
} finally {
  if ($p -and !$p.HasExited) { & taskkill /PID $p.Id /T /F | Out-Null }
}
