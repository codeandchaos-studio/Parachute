param(
    [switch]$SkipUiBuild
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Pkg = Get-Content (Join-Path $Root "package.json") -Raw | ConvertFrom-Json
$Version = $Pkg.version
$ReleaseDir = Join-Path $Root "release"
$AndroidReleaseDir = Join-Path $ReleaseDir "android"
$AndroidOlderDir = Join-Path $AndroidReleaseDir "older"
New-Item -ItemType Directory -Force -Path $ReleaseDir, $AndroidReleaseDir, $AndroidOlderDir | Out-Null

# Move any older Android APKs into release/android/older/
Get-ChildItem $ReleaseDir -File -Filter "Parachute-*.apk" | ForEach-Object {
    $Target = if ($_.Name -eq "Parachute-$Version.apk") { Join-Path $AndroidReleaseDir $_.Name } else { Join-Path $AndroidOlderDir $_.Name }
    Move-Item $_.FullName $Target -Force
}
Get-ChildItem $AndroidReleaseDir -File -Filter "Parachute-*.apk" | Where-Object { $_.Name -ne "Parachute-$Version.apk" } | ForEach-Object {
    Move-Item $_.FullName (Join-Path $AndroidOlderDir $_.Name) -Force
}

Write-Host "==> Packaging Parachute v$Version for Android"

if (-not $SkipUiBuild) {
    Write-Host "==> Building shared UI..."
    Push-Location $Root
    npm run build:ui
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "UI build failed." }
    Pop-Location
}

$AssetsWww = Join-Path $Root "android\app\src\main\assets\www"
if (Test-Path $AssetsWww) { Remove-Item $AssetsWww -Recurse -Force }
New-Item -ItemType Directory -Force -Path $AssetsWww | Out-Null
Copy-Item -Path (Join-Path $Root "ui\dist\*") -Destination $AssetsWww -Recurse -Force

# Locate Android SDK
$SdkDir = if ($env:ANDROID_HOME) { $env:ANDROID_HOME }
          elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT }
          else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }

if (-not (Test-Path $SdkDir)) {
    throw "Android SDK not found at $SdkDir. Set ANDROID_HOME first."
}

$SdkEscaped = $SdkDir.Replace("\", "\\")
Set-Content -Path (Join-Path $Root "android\local.properties") -Value "sdk.dir=$SdkEscaped" -Encoding ASCII

# Prefer JDK 17 for AGP 8.7 stability
$Jdk17 = "C:\Program Files\Java\jdk-17"
if (Test-Path $Jdk17) {
    $env:JAVA_HOME = $Jdk17
    $env:PATH = "$Jdk17\bin;$env:PATH"
}

# Locate Gradle executable from system PATH or cached Gradle wrapper distribution
$GradleCmd = (Get-Command gradle -ErrorAction SilentlyContinue).Source
if (-not $GradleCmd) {
    $Candidate = Get-ChildItem "$env:USERPROFILE\.gradle\wrapper\dists" -Recurse -Filter "gradle.bat" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -like "*8.11.1*" -or $_.FullName -like "*8.14*" } |
        Select-Object -First 1
    if ($Candidate) { $GradleCmd = $Candidate.FullName }
}
if (-not $GradleCmd) {
    throw "Gradle executable not found. Install Gradle 8.11+ or add gradle to PATH."
}

Write-Host "==> Using Gradle: $GradleCmd"
Write-Host "==> Using JAVA_HOME: $env:JAVA_HOME"

$env:GRADLE_OPTS = "-Xmx3072m -Dfile.encoding=UTF-8"
Push-Location (Join-Path $Root "android")
& $GradleCmd assembleRelease --stacktrace
$BuildExit = $LASTEXITCODE
Pop-Location
if ($BuildExit -ne 0) { throw "Android APK build failed." }

$ApkSrc = Join-Path $Root "android\app\build\outputs\apk\release\app-release.apk"
if (-not (Test-Path $ApkSrc)) {
    throw "Expected APK not found at $ApkSrc"
}

$ApkDst = Join-Path $AndroidReleaseDir "Parachute-$Version.apk"
Copy-Item $ApkSrc $ApkDst -Force

Write-Host "==> Updating SHA256SUMS.txt..."
$SumFile = Join-Path $ReleaseDir "SHA256SUMS.txt"
$WinReleaseDir = Join-Path $ReleaseDir "windows"
$LatestFiles = @()
if (Test-Path $WinReleaseDir) { $LatestFiles += Get-ChildItem $WinReleaseDir -File -Filter "Parachute-*.exe" }
if (Test-Path $AndroidReleaseDir) { $LatestFiles += Get-ChildItem $AndroidReleaseDir -File -Filter "Parachute-*.apk" }
$Lines = @()
$LatestFiles | Sort-Object Name | ForEach-Object {
    $Hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $Lines += "$Hash  $($_.Name)"
}
$Lines | Set-Content -Path $SumFile -Encoding ASCII

Write-Host "==> Android packaging complete:"
Get-Item $ApkDst | Select-Object Name, @{N='SizeMB';E={[math]::Round($_.Length/1MB,2)}}
