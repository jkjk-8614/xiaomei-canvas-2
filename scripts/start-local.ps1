$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

$root = Split-Path -Parent $PSScriptRoot
$native = Join-Path $root 'src-tauri'
$target = Join-Path $native 'target'
$release = Join-Path $target 'release\app.exe'
$debug = Join-Path $target 'debug\app.exe'
$receipt = Join-Path $target 'local-launch.build'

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

function Get-BuildInputsHash {
    $inputs = @(
        Get-ChildItem -LiteralPath $root -File -Force | Where-Object {
            $_.Name -match '^(index\.html|package(-lock)?\.json|tsconfig.*\.json|vite\.config\..+|\.env(\..+)?|LICENSE|THIRD-PARTY-NOTICES\.md)$'
        }
        Get-ChildItem -LiteralPath $native -File -Force | Where-Object {
            $_.Name -match '^(Cargo\.(toml|lock)|build\.rs|tauri.*\.conf\.json)$'
        }
        foreach ($relativePath in @('src', 'public', '.cargo', 'src-tauri/src', 'src-tauri/capabilities', 'src-tauri/icons', 'src-tauri/.cargo')) {
            $path = Join-Path $root $relativePath
            if (Test-Path -LiteralPath $path -PathType Container) {
                Get-ChildItem -LiteralPath $path -File -Recurse -Force
            }
        }
    )
    $entries = foreach ($file in $inputs | Sort-Object FullName) {
        $relativeName = $file.FullName.Substring($root.Length + 1)
        '{0}:{1}' -f $relativeName, (Get-FileSha256 $file.FullName)
    }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        [Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($entries -join "`n")))
    } finally {
        $sha.Dispose()
    }
}

function Get-BuildReceipt($inputsHash) {
    if (Test-Path -LiteralPath $release -PathType Leaf) {
        '{0}:{1}' -f $inputsHash, (Get-FileSha256 $release)
    }
}

$lock = $null
try {
    [void][IO.Directory]::CreateDirectory($target)
    try {
        $lock = [IO.File]::Open((Join-Path $target 'local-launch.lock'), 'OpenOrCreate', 'Write', 'None')
    } catch [IO.IOException] {
        if (($_.Exception.HResult -band 0xffff) -ne 32) { throw }
        [void][Windows.Forms.MessageBox]::Show('小美画布正在启动，请稍候。', '小美画布')
        exit 0
    }

    do {
        $inputsHash = Get-BuildInputsHash
        $currentBuild = Get-BuildReceipt $inputsHash
        $needsBuild = !$currentBuild -or !(Test-Path -LiteralPath $receipt) -or
            [IO.File]::ReadAllText($receipt) -ne $currentBuild

        $running = @(Get-Process -Name 'app' -ErrorAction SilentlyContinue | Where-Object { $_.Path -in $release, $debug })
        if (!$running) { break }

        $runningRelease = $running | Where-Object Path -EQ $release | Select-Object -First 1
        if (!$needsBuild -and $runningRelease) {
            $shell = New-Object -ComObject WScript.Shell
            [void]$shell.AppActivate($runningRelease.Id)
            exit 0
        }

        $message = if ($needsBuild) {
            '需要重新构建小美画布。请保存工作并关闭当前窗口，再点「重试」。'
        } else {
            '项目的开发版正在运行。请保存工作并关闭开发版，再点「重试」打开本地构建。'
        }
        if ([Windows.Forms.MessageBox]::Show($message, '小美画布', 'RetryCancel', 'Information') -ne 'Retry') {
            exit 0
        }
    } while ($true)

    if ($needsBuild) {
        if (!(Get-Command npm.cmd -ErrorAction SilentlyContinue) -or
            !(Test-Path -LiteralPath (Join-Path $root 'node_modules\@tauri-apps\cli\package.json'))) {
            throw '请先安装 Node.js，并在项目目录执行 npm.cmd ci，再双击启动。'
        }
        $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
        $env:Path = "$cargoBin;$env:Path"
        $env:CARGO_TARGET_DIR = $target

        $buildCommand = '/d /c "title 小美画布 - 正在构建 && npm.cmd run tauri build -- --no-bundle || (pause & exit /b 1)"'
        $build = Start-Process -FilePath $env:ComSpec -ArgumentList $buildCommand -WorkingDirectory $root -WindowStyle Normal -PassThru
        # Wait for the command's exit code without waiting for detached child processes.
        $build.WaitForExit()
        if ($build.ExitCode -ne 0) { throw '构建失败，请按构建窗口中的错误提示处理后重试。' }

        $builtReceipt = Get-BuildReceipt $inputsHash
        if (!$builtReceipt) { throw '构建完成后找不到本地程序。' }
        if ((Get-BuildInputsHash) -ne $inputsHash) {
            throw '构建期间源码有改动，请再次双击启动以构建最新版本。'
        }
        [IO.File]::WriteAllText($receipt, $builtReceipt)
    }

    Start-Process -FilePath $release -WorkingDirectory $root
} catch {
    $_ | Out-String | Set-Content -LiteralPath (Join-Path $target 'local-launch.log') -Encoding UTF8 -ErrorAction SilentlyContinue
    Write-Error -ErrorRecord $_ -ErrorAction Continue
    [void][Windows.Forms.MessageBox]::Show($_.Exception.Message, '小美画布启动失败', 'OK', 'Error')
    exit 2
} finally {
    if ($lock) { $lock.Dispose() }
}
