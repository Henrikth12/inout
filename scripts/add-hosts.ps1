# Tilføjer inout.test i Windows-hostsfilen.
# Kræver administratorrettigheder: højreklik -> "Kør med PowerShell som administrator".
$hosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$line = '127.0.0.1      inout.test                #laragon magic!'

$content = Get-Content -LiteralPath $hosts -Raw
if ($content -match 'inout\.test') {
  Write-Output 'inout.test er allerede i hostsfilen.'
} else {
  Add-Content -LiteralPath $hosts -Value ("`r`n" + $line)
  Write-Output 'inout.test er nu tilføjet i hostsfilen.'
}
