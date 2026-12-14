param(
  [ValidateSet('primary','secondary','third')][string]$Profile = 'primary',
  [switch]$NoBackground,
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Default is the V19 local dashboard. Explicit legacy -Port/-DataDir calls retain V15 monitor behavior.
if (-not $PSBoundParameters.ContainsKey('DataDir') -and (-not $PSBoundParameters.ContainsKey('Port') -or $Port -in @(8795,8796,8797))) {
  if ($PSBoundParameters.ContainsKey('Port')) {
    $portProfile = @{8795='primary';8796='secondary';8797='third'}[$Port]
    if ($PSBoundParameters.ContainsKey('Profile') -and $Profile -ne $portProfile) { throw 'Profile and port conflict.' }
    $Profile = $portProfile
  }
  $node19 = (Get-Command node.exe -ErrorAction Stop).Source
  $manager19 = Join-Path (Split-Path -Parent $PSScriptRoot) 'local\lifecycle.mjs'
  $args19 = @('restart', $Profile)
  & $node19 $manager19 @args19
  exit $LASTEXITCODE
}
if ($PSBoundParameters.ContainsKey('Profile')) { throw 'Profile cannot be combined with legacy monitor arguments.' }


& (Join-Path $PSScriptRoot 'Stop-Studio.ps1') -Port $Port -DataDir $DataDir
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& (Join-Path $PSScriptRoot 'Start-Studio.ps1') -NoBackground:$NoBackground -Port $Port -DataDir $DataDir
exit $LASTEXITCODE
