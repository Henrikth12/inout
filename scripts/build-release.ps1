<#
.SYNOPSIS
  Bygger en ny udgivelse af In/Out: bumper versionen, bygger zip'en FLAT
  (uden en mappe oveni), arkiverer den forrige og opdaterer RELEASES.md.

.EXAMPLE
  pwsh -File scripts/build-release.ps1 -Bump patch -Notes "CSV-import, ny fejlside"

.OUTPUTS
  ..\inout-<version>.zip   ← denne skal uploades
#>
[CmdletBinding()]
param(
  [ValidateSet('patch', 'minor', 'major')] [string] $Bump = 'patch',
  [switch] $KeepVersion,
  [string] $Notes = '',
  [string] $Root = ''
)

$ErrorActionPreference = 'Stop'

# ...\inout\scripts -> ...\inout (kilderne) -> ...\workspace (zip og log)
$src = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
if (-not $Root) { $Root = Split-Path -Parent $src }
if (-not (Test-Path -LiteralPath $src)) { throw "Kilder ikke fundet: $src" }

# ---------------------------------------------------------------- version
$pkgPath = Join-Path $src 'package.json'
$pkg = Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json
$parts = $pkg.version -split '\.'
if (-not $KeepVersion) {
  switch ($Bump) {
    'patch' { $parts[2] = [int]$parts[2] + 1 }
    'minor' { $parts[1] = [int]$parts[1] + 1; $parts[2] = 0 }
    'major' { $parts[0] = [int]$parts[0] + 1; $parts[1] = 0; $parts[2] = 0 }
  }
  $pkg.version = ($parts -join '.')
  $pkg | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $pkgPath -Encoding UTF8
}
$version = [string]$pkg.version
Write-Host "Version: $version"

# ------------------------------------------------------------------- data
# Mappen skal følge med som en tom mappe, så appen har noget at skrive i.
# .gitkeep er en tom fil, der holder mappen i zip'en.
$dataSrc = Join-Path $src 'data'
if (-not (Test-Path -LiteralPath $dataSrc)) { New-Item -ItemType Directory -Path $dataSrc -Force | Out-Null }
$keep = Join-Path $dataSrc '.gitkeep'
if (-not (Test-Path -LiteralPath $keep)) { Set-Content -LiteralPath $keep -Value '' -NoNewline }

# ------------------------------------------------------------------- stage
# En unik mappe hver gang, så ingen gammel fil kan blive hængende. Den
# bliver liggende i %TEMP% og ryddes op af Windows selv.
$stage = Join-Path $env:TEMP ('inout-stage-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null

# Rodfiler (også punktfiler som .htaccess og .gitignore)
Get-ChildItem -LiteralPath $src -File -Force | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $stage $_.Name) -Force
}

# Undermapper
foreach ($d in @('public', 'scripts')) {
  $target = Join-Path $stage $d
  New-Item -ItemType Directory -Path $target -Force | Out-Null
  Get-ChildItem -LiteralPath (Join-Path $src $d) -Recurse -File -Force | ForEach-Object {
    $rel = $_.FullName.Substring((Join-Path $src $d).Length).TrimStart('\')
    $dest = Join-Path $target $rel
    New-Item -ItemType Directory -Path (Split-Path $dest -Parent) -Force | Out-Null
    Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
  }
}

# data/-mappen: kun punktfiler (.gitkeep og .htaccess) — aldrig min egen database.
# .htaccess blokerer, at webserveren serverer data-mappen direkte, hvis den
# en dag skulle ligge i document root.
New-Item -ItemType Directory -Path (Join-Path $stage 'data') -Force | Out-Null
Get-ChildItem -LiteralPath $dataSrc -File -Force | Where-Object { $_.Name -like '.*' } | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $stage "data\$($_.Name)") -Force
}

# --------------------------------------------------------------------- zip
$zip = Join-Path $Root "inout-$version.zip"
if (Test-Path -LiteralPath $zip) { throw "Zip'en findes allerede: $zip" }

# Navneliste, så punktfiler og tomme mapper kommer med — og uden præfiks.
$listFile = Join-Path $env:TEMP ('inout-files-' + [guid]::NewGuid().ToString('N') + '.txt')
$names = Get-ChildItem -LiteralPath $stage -Force | ForEach-Object { $_.Name }
$names | Set-Content -LiteralPath $listFile -Encoding ASCII

tar.exe -a -c -f $zip -C $stage -T $listFile
if ($LASTEXITCODE -ne 0) { throw "tar fejlede med kode $LASTEXITCODE" }
if (-not (Test-Path -LiteralPath $zip)) { throw "Zip'en blev ikke oprettet: $zip" }

# --------------------------------------------------------------- arkivér
# Kun tidligere *app*-udgivelser — guide-zip'en skal blive liggende.
$releases = Join-Path $Root 'releases'
Get-ChildItem -LiteralPath $Root -Filter 'inout-*.zip' -File -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.Name -match '^inout-\d+\.\d+\.\d+\.zip$' -and $_.FullName -ne $zip) {
    New-Item -ItemType Directory -Path $releases -Force | Out-Null
    Move-Item -LiteralPath $_.FullName -Destination (Join-Path $releases $_.Name) -Force
    Write-Host "Arkiveret: $($_.Name) -> releases/"
  }
}

# ------------------------------------------------------------- RELEASES.md
$relPath = Join-Path $src 'RELEASES.md'
if (Test-Path -LiteralPath $relPath) {
  $text = Get-Content -LiteralPath $relPath -Raw
  $row = "| **$version** | $(Get-Date -Format 'd. MMM yyyy') | $Notes | ``inout-$version.zip`` → udpak **i application root**. |"
  if ($text -notmatch [regex]::Escape("**$version**")) {
    # Sæt den nye række lige efter tabelens adskillelseslinje
    $text = [regex]::Replace($text, '(?m)^(\| --- \| --- \| --- \| --- \|\r?\n)', "`$1$row`r`n", 1)
    Set-Content -LiteralPath $relPath -Value $text -Encoding UTF8 -NoNewline
  }
}

# --------------------------------------------------------------- rapport
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [System.IO.Compression.ZipFile]::OpenRead($zip)
$entries = $z.Entries | ForEach-Object { $_.FullName }
$z.Dispose()
$backslashes = @($entries | Where-Object { $_ -match '\\' }).Count
# En "indpakning" ville være: alle poster ligger under én og samme mappe.
$top = @($entries | ForEach-Object { ($_ -split '/')[0] } | Sort-Object -Unique)
$wrapper = if ($top.Count -eq 1 -and $entries[0] -match '/') { $top[0] } else { '' }

Write-Host ''
Write-Host "FÆRDIG: $zip" -ForegroundColor Green
Write-Host "  størrelse   : $((Get-Item -LiteralPath $zip).Length) bytes"
Write-Host "  filer      : $(($entries | Where-Object { -not $_.EndsWith('/') }).Count)"
Write-Host "  bagvendt   : $backslashes (skal være 0)"
Write-Host "  indpakning : $(if ($wrapper) { "$wrapper (SKAL VÆRE TOM!)" } else { 'ingen (flad) — korrekt' })"
Write-Host ''
Write-Host 'UPLOAD:'
Write-Host "  1. $zip → cPanel File Manager → application root → Extract"
Write-Host "  2. data/ skal have Permissions 755"
Write-Host "  3. Start App (aldrig Run JS Script)"
Write-Host "  4. Tjek https://<din-domæne>/health → version skal være $version"
