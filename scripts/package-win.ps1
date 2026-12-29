param(
    [switch]$SkipUiBuild
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Pkg = Get-Content (Join-Path $Root "package.json") -Raw | ConvertFrom-Json
$Version = $Pkg.version

$ReleaseDir = Join-Path $Root "release"
$WinReleaseDir = Join-Path $ReleaseDir "windows"
$WinOlderDir = Join-Path $WinReleaseDir "older"
New-Item -ItemType Directory -Force -Path $ReleaseDir, $WinReleaseDir, $WinOlderDir | Out-Null

# Move any older Windows binaries into release/windows/older/
Get-ChildItem $ReleaseDir -File -Filter "Parachute-*.exe" | ForEach-Object {
    $Target = if ($_.Name -like "*-$Version.exe") { Join-Path $WinReleaseDir $_.Name } else { Join-Path $WinOlderDir $_.Name }
    Move-Item $_.FullName $Target -Force
}
Get-ChildItem $WinReleaseDir -File -Filter "Parachute-*.exe" | Where-Object { $_.Name -notlike "*-$Version.exe" } | ForEach-Object {
    Move-Item $_.FullName (Join-Path $WinOlderDir $_.Name) -Force
}

Write-Host "==> Packaging Parachute v$Version for Windows"

if (-not $SkipUiBuild) {
    Write-Host "==> Building shared UI..."
    Push-Location $Root
    npm run build:ui
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "UI build failed." }
    Pop-Location
}

Write-Host "==> Archiving UI bundle for single-file embedding..."
$UiDist = Join-Path $Root "ui\dist"
$ZipPath = Join-Path $Root "desktop-win\wwwroot.zip"
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
Compress-Archive -Path (Join-Path $UiDist "*") -DestinationPath $ZipPath -Force

Write-Host "==> Publishing Windows Portable executable (win-x64 single-file)..."
$WinPublishDir = Join-Path $Root "desktop-win\bin\publish-win-x64"
if (Test-Path $WinPublishDir) { Remove-Item $WinPublishDir -Recurse -Force }

dotnet publish (Join-Path $Root "desktop-win\Parachute.Win.csproj") `
    -c Release `
    -r win-x64 `
    --self-contained true `
    -p:Version=$Version `
    -p:AssemblyVersion="$Version.0" `
    -p:FileVersion="$Version.0" `
    -p:PublishSingleFile=true `
    -p:IncludeAllContentForSelfExtract=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:EnableCompressionInSingleFile=true `
    -p:DebugType=none `
    -o $WinPublishDir
if ($LASTEXITCODE -ne 0) { throw "Portable Windows build failed." }

$PortableSrc = Join-Path $WinPublishDir "Parachute.exe"
$PortableDst = Join-Path $WinReleaseDir "Parachute-Portable-$Version.exe"
Copy-Item $PortableSrc $PortableDst -Force

Write-Host "==> Embedding portable executable into custom Parachute Setup installer..."
$PayloadDir = Join-Path $Root "installer-win\payload"
New-Item -ItemType Directory -Force -Path $PayloadDir | Out-Null
Copy-Item $PortableDst (Join-Path $PayloadDir "Parachute.exe") -Force

$SetupPublishDir = Join-Path $Root "installer-win\bin\publish-win-x64"
if (Test-Path $SetupPublishDir) { Remove-Item $SetupPublishDir -Recurse -Force }

dotnet publish (Join-Path $Root "installer-win\Parachute.Setup.csproj") `
    -c Release `
    -r win-x64 `
    --self-contained true `
    -p:Version=$Version `
    -p:AssemblyVersion="$Version.0" `
    -p:FileVersion="$Version.0" `
    -p:PublishSingleFile=true `
    -p:IncludeAllContentForSelfExtract=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:EnableCompressionInSingleFile=true `
    -p:DebugType=none `
    -o $SetupPublishDir
if ($LASTEXITCODE -ne 0) { throw "Windows Setup installer build failed." }

$SetupSrc = Join-Path $SetupPublishDir "Parachute-Setup.exe"
$SetupDst = Join-Path $WinReleaseDir "Parachute-Setup-$Version.exe"
Copy-Item $SetupSrc $SetupDst -Force

Write-Host "==> Updating SHA256SUMS.txt..."
$SumFile = Join-Path $ReleaseDir "SHA256SUMS.txt"
$AndroidReleaseDir = Join-Path $ReleaseDir "android"
$LatestFiles = @()
if (Test-Path $WinReleaseDir) { $LatestFiles += Get-ChildItem $WinReleaseDir -File -Filter "Parachute-*.exe" }
if (Test-Path $AndroidReleaseDir) { $LatestFiles += Get-ChildItem $AndroidReleaseDir -File -Filter "Parachute-*.apk" }
$Lines = @()
$LatestFiles | Sort-Object Name | ForEach-Object {
    $Hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $Lines += "$Hash  $($_.Name)"
}
$Lines | Set-Content -Path $SumFile -Encoding ASCII

Write-Host "==> Windows packaging complete:"
Get-Item $PortableDst, $SetupDst | Select-Object Name, @{N='SizeMB';E={[math]::Round($_.Length/1MB,2)}}
