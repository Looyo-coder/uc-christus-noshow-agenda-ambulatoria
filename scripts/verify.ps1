$ErrorActionPreference = 'Stop'

Push-Location (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
try {
    Write-Host 'Checking diff whitespace...'
    & git diff --check
    if ($LASTEXITCODE -ne 0) {
        throw 'git diff --check failed.'
    }

    Write-Host 'Checking that data/ has no tracked files...'
    $trackedDataFiles = @(& git ls-files -- data/)
    if ($LASTEXITCODE -ne 0) {
        throw 'git ls-files data/ failed.'
    }
    if ($trackedDataFiles.Count -gt 0) {
        $trackedDataFiles | ForEach-Object { Write-Host $_ }
        throw 'Tracked files were found under data/.'
    }

    Write-Host 'Running Node.js tests...'
    & node --test tests/*.test.ts
    if ($LASTEXITCODE -ne 0) {
        throw 'Node.js tests failed.'
    }

    $typeScriptCompiler = Join-Path (Get-Location).Path 'node_modules\.bin\tsc.cmd'
    if (Test-Path -LiteralPath $typeScriptCompiler -PathType Leaf) {
        Write-Host 'Running TypeScript typecheck...'
        & npm run typecheck
        if ($LASTEXITCODE -ne 0) {
            throw 'npm run typecheck failed.'
        }
    }
    else {
        Write-Warning 'Skipping typecheck: node_modules/.bin/tsc.cmd is not installed.'
    }

    Write-Host 'VERIFY OK'
}
finally {
    Pop-Location
}
