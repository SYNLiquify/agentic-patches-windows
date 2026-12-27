$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$PluginRoot = if ($env:GEMINI_PLUGINS_DIR) { $env:GEMINI_PLUGINS_DIR } else { Join-Path $env:USERPROFILE ".gemini\config\plugins" }

function Sync-Tree([string]$Rel) {
  $Src = Join-Path (Join-Path $RepoRoot "plugins") $Rel
  $Dst = Join-Path $PluginRoot $Rel
  if (-not (Test-Path $Src -PathType Container)) {
    throw "missing source directory: $Src"
  }
  New-Item -ItemType Directory -Force -Path $Dst | Out-Null
  Copy-Item -Path (Join-Path $Src "*") -Destination $Dst -Recurse -Force
  Write-Output "synced plugins\$Rel -> $Dst"
}

Sync-Tree "john-book"
Sync-Tree "vida-global\rules"
Sync-Tree "vida-global\skills\blunt-rotation"
