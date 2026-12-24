function Get-FileSha256([string]$path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $stream = [IO.File]::OpenRead($path)
        try {
            [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
        } finally {
            $stream.Dispose()
        }
    } finally {
        $sha.Dispose()
    }
}

function Save-CanvasRelease([string]$exe, [string]$verifiedHash) {
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { return }
    $directory = Split-Path -Parent $exe
    # Retrying an unverified build must not accumulate snapshots.
    if ($verifiedHash -match '^[a-f0-9]{64}$') {
        $previous = Join-Path $directory "app.before-local-$verifiedHash.exe"
        if ((Test-Path -LiteralPath $previous) -and (Get-FileSha256 $previous) -eq $verifiedHash) { return }
    }
    $hash = Get-FileSha256 $exe
    $backup = Join-Path $directory "app.before-local-$hash.exe"
    if (!(Test-Path -LiteralPath $backup)) {
        [IO.File]::Copy($exe, $backup)
    }
    if ((Get-FileSha256 $backup) -ne $hash) {
        throw "Backup verification failed: $backup"
    }
}

function Wait-CanvasRelease([string]$exe, [System.Diagnostics.Process]$process) {
    # Require a responsive window for five consecutive seconds.
    $ready = 0
    foreach ($attempt in 1..60) {
        Start-Sleep -Milliseconds 500
        $process.Refresh()
        if ($process.HasExited -or $process.Path -ne $exe) { return $false }
        if ($process.MainWindowHandle -ne [IntPtr]::Zero -and $process.Responding) {
            $ready++
            if ($ready -ge 10) { return $true }
        } else { $ready = 0 }
    }
    return $false
}

function Remove-OldCanvasBackups([string]$exe, [System.Diagnostics.Process]$process, [string]$verifiedHash) {
    $current = Get-Item -LiteralPath $exe
    if ($current.Name -ne 'app.exe' -or $current.LastWriteTime -gt $process.StartTime) { return }
    $copies = @(Get-ChildItem -LiteralPath $current.DirectoryName -File | Where-Object {
        $_.Name -match '^app\.(before-[a-z0-9-]+\.exe|running-\d+-[a-f0-9-]+\.exe|exe\.prev)$' -and
        !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        $_.LastWriteTimeUtc -le $current.LastWriteTimeUtc -and
        $_.VersionInfo.ProductName -in @('小美画布', '小美画布2.0')
    } | Sort-Object LastWriteTimeUtc -Descending)
    if (!$copies) { return }
    $hash = (Get-FileSha256 $exe)
    # A more recent build may have failed its launch check.
    $keep = $null
    foreach ($candidate in $copies) {
        $candidateHash = Get-FileSha256 $candidate.FullName
        if ($candidateHash -eq $hash) { continue }
        if (!$keep) { $keep = $candidate }
        if ($candidateHash -eq $verifiedHash) { $keep = $candidate; break }
        if (!$verifiedHash -or $verifiedHash -eq $hash) { break }
    }
    $running = @(Get-Process -Name 'app.before-*','app.running-*' -ErrorAction SilentlyContinue |
        ForEach-Object { $_.Path })
    foreach ($copy in $copies) {
        if ($copy -eq $keep -or $copy.FullName -in $running) { continue }
        if ($process.HasExited -or $process.Path -ne $exe) { return }
        Remove-Item -LiteralPath $copy.FullName -ErrorAction Continue
    }
}
