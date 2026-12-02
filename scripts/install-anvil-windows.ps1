$ErrorActionPreference = 'Stop'
$pilotTools = Join-Path $env:LOCALAPPDATA 'zk-iotoracle-m1-tools'
New-Item -ItemType Directory -Force -Path $pilotTools | Out-Null
$foundryZip = Join-Path $pilotTools 'foundry_v1.7.1_win32_amd64.zip'
if (-not (Test-Path -LiteralPath $foundryZip)) {
    curl.exe --fail --location --silent --show-error --retry 2 --max-time 300 'https://github.com/foundry-rs/foundry/releases/download/v1.7.1/foundry_v1.7.1_win32_amd64.zip' -o $foundryZip
    if ($LASTEXITCODE -ne 0) { throw 'Foundry release download failed.' }
}
$wanted = '6d41121b4bbb809845821c903619cfee75ed364f2bdc58a6787c9b0454114537'
if ((Get-FileHash -LiteralPath $foundryZip -Algorithm SHA256).Hash -ne $wanted) {
    throw 'Foundry archive SHA-256 mismatch.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($foundryZip)
try {
    $entry = $archive.GetEntry('anvil.exe')
    if (-not $entry) { throw 'The release archive does not contain anvil.exe.' }
    $anvilPath = Join-Path $pilotTools 'anvil.exe'
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $anvilPath, $true)
    & $anvilPath --version
    Write-Output $anvilPath
} finally { $archive.Dispose() }
