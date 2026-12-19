# Starts the agent-watch relay in the background, logging to relay/relay.log.
# Usage: .\start-relay.ps1 [-StallAfterS 600] [-HoldS 120]
param([int]$StallAfterS = 600, [int]$HoldS = 120)
$relayDir = Join-Path $PSScriptRoot '..'
$env:AW_STALL_AFTER_S = "$StallAfterS"
$env:AW_HOLD_S = "$HoldS"
$p = Start-Process node -ArgumentList 'relay.js' -WorkingDirectory $relayDir -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $relayDir 'relay.log') -RedirectStandardError (Join-Path $relayDir 'relay.err.log') -PassThru
Write-Host "relay pid $($p.Id)  (stall_after_s=$StallAfterS hold_s=$HoldS)  log: relay\relay.log"
