# Starts the Firebase Realtime Database emulator for agent-watch (P0).
# 0.0.0.0:9000, project/namespace demo-agentwatch, no Google login needed.
# First run downloads the emulator jar into ~/.cache/firebase/emulators.
$ErrorActionPreference = 'Stop'

# firebase-tools 15 requires Java 21+. Uses AW_JAVA_HOME if set (a JDK just for this),
# otherwise JAVA_HOME; e.g. the Android Studio JBR: <Android Studio>\jbr.
$jdk = if ($env:AW_JAVA_HOME) { $env:AW_JAVA_HOME } else { $env:JAVA_HOME }
if (-not $jdk -or -not (Test-Path (Join-Path $jdk 'bin\java.exe'))) {
    Write-Error "No JDK found: set JAVA_HOME (or AW_JAVA_HOME) to a JDK 21 or newer (got '$jdk')."
}
$release = Join-Path $jdk 'release'
$major = 0
if ((Test-Path $release) -and ((Get-Content $release -Raw) -match 'JAVA_VERSION="(\d+)')) { $major = [int]$Matches[1] }
if (-not $major) {
    $v = cmd /c "`"$jdk\bin\java.exe`" -version 2>&1" | Out-String
    if ($v -match 'version "(\d+)') { $major = [int]$Matches[1] }
}
if ($major -lt 21) {
    Write-Error "The JDK at '$jdk' is not Java 21 or newer (found: $(if ($major) { $major } else { 'unknown' })). Point JAVA_HOME (or AW_JAVA_HOME) at a JDK 21+."
}
$env:JAVA_HOME = $jdk
$env:PATH = "$jdk\bin;$env:PATH"
Write-Host "JAVA_HOME=$jdk (Java $major)"

Set-Location (Join-Path $PSScriptRoot '..')
firebase emulators:start --only database --project demo-agentwatch
