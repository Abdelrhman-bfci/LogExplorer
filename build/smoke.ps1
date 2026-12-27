param([Parameter(Mandatory)][string]$AppPath)

$report = Join-Path $env:RUNNER_TEMP 'flowline-smoke.txt'
$process = Start-Process -FilePath $AppPath -ArgumentList '--smoke-test' -Wait -PassThru
if ($process.ExitCode -ne 0) {
  if (Test-Path $report) { Get-Content -LiteralPath $report }
  throw "$AppPath exited with $($process.ExitCode)"
}
