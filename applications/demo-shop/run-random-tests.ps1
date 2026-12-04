<#
  Runs a random selection of Playwright tests.

  -Pool  regression (default) | all | go | no-go | hold
         "all" is one pool of every spec: regression + the go/no-go/hold suites.
  -Min / -Max  how many tests to pick (inclusive, default 5..8).

  Examples:
    .\run-random-tests.ps1 -Pool all
    .\run-random-tests.ps1 -Pool all -Min 3 -Max 4
    npm.cmd run test:random -- -Pool all
#>
param(
  [ValidateSet('regression', 'all', 'go', 'no-go', 'hold')] [string] $Pool = 'regression',
  [int] $Min = 5,
  [int] $Max = 8
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if ($Pool -eq 'regression') { Remove-Item Env:SUITE -ErrorAction SilentlyContinue } else { $env:SUITE = $Pool }

# "--list" prints "  <file>:<line>:<col> › <title>"; keep "<file>:<line>" with forward slashes
# (Playwright treats CLI filters as regexes, so Windows backslashes would not match).
$all = @(npx.cmd playwright test --list |
  Select-String '^\s+(\S+\.spec\.ts:\d+):\d+ ' |
  ForEach-Object { $_.Matches[0].Groups[1].Value.Replace('\', '/') })
if ($all.Count -eq 0) { throw "No tests found in pool '$Pool'." }

$count = [Math]::Min((Get-Random -Minimum $Min -Maximum ($Max + 1)), $all.Count)
$pick = @($all | Get-Random -Count $count)
# An empty filter list would make Playwright run the whole pool.
if ($pick.Count -eq 0) { throw 'No tests picked.' }

Write-Host "Pool '$Pool': picked $($pick.Count) of $($all.Count) tests:"
$pick | ForEach-Object { Write-Host "  $_" }
npx.cmd playwright test @pick
exit $LASTEXITCODE
