<#
  Runs a random selection of Playwright tests, then (by default) triages the run on the dashboard:
  failures are re-run through Playwright MCP and the dashboard opens with GO / NO-GO / HOLD.

  -Pool  regression (default) | all | go | no-go | hold
         "all" is one pool of every spec: regression + the go/no-go/hold suites.
  -Min / -Max  how many tests to pick (inclusive, default 5..8).
  -TestsOnly   only run the picked tests with Playwright (no dashboard, no MCP).

  Examples (from the repo root):
    npm.cmd run e2e:random -- -Pool all
    npm.cmd run e2e:random -- -Pool all -Min 3 -Max 4
    npm.cmd run e2e:random -- -Pool all -TestsOnly
#>
param(
  [ValidateSet('regression', 'all', 'go', 'no-go', 'hold')] [string] $Pool = 'regression',
  [int] $Min = 5,
  [int] $Max = 8,
  [switch] $TestsOnly
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if ($Min -lt 1 -or $Max -lt $Min) { throw "Expected 1 <= Min <= Max (got Min=$Min, Max=$Max)." }

if (-not $TestsOnly) {
  # The live demo picks the tests, runs them, starts the dashboard and opens it in the browser.
  $demoArgs = [System.Collections.Generic.List[string]]::new()
  $demoArgs.Add('run-live-demo.mjs')
  if ($Pool -ne 'regression') { $demoArgs.Add("--suite=$Pool") }
  $demoArgs.Add("--random=$Min-$Max")
  node $demoArgs
  exit $LASTEXITCODE
}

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
