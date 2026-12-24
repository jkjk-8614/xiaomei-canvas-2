param([switch]$Rebuild)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-backups.ps1')
Add-Type -AssemblyName System.Windows.Forms

$root = Split-Path -Parent $PSScriptRoot
$native = Join-Path $root 'src-tauri'
$target = Join-Path $native 'target'
$release = Join-Path $target 'release\app.exe'
$debug = Join-Path $target 'debug\app.exe'
$receipt = Join-Path $target 'local-launch.build'

function Get-BuildInputsHash {
    $inputs = @(
        Get-ChildItem -LiteralPath $root -File -Force | Where-Object {
            $_.Name -match '^(index\.html|package(-lock)?\.json|tsconfig.*\.json|vite\.config\..+|\.env(\..+)?|LICENSE|THIRD-PARTY-NOTICES\.md)$'
        }
        Get-ChildItem -LiteralPath $native -File -Force | Where-Object {
            $_.Name -match '^(Cargo\.(toml|lock)|build\.rs|flow\.cjs|tauri.*\.conf\.json)$'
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

function Show-CanvasWindow([int]$processId) {
    # When minimized, Process.MainWindowHandle can point to Tao's event window.
    if (!('CanvasLauncher.Windows' -as [type])) {
        Add-Type -Namespace CanvasLauncher -Name Windows -MemberDefinition @'
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr window, out int processId);
        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")]
        public static extern bool ShowWindowAsync(IntPtr window, int command);
        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr window);
'@
    }

    $window = [IntPtr]::Zero
    do {
        $window = [CanvasLauncher.Windows]::FindWindowEx([IntPtr]::Zero, $window, 'Tauri Window', [NullString]::Value)
        if ($window -eq [IntPtr]::Zero) { return $false }
        $ownerId = 0
        [void][CanvasLauncher.Windows]::GetWindowThreadProcessId($window, [ref]$ownerId)
    } until ($ownerId -eq $processId)

    if ([CanvasLauncher.Windows]::IsIconic($window)) {
        [void][CanvasLauncher.Windows]::ShowWindowAsync($window, 9) # SW_RESTORE
    }
    [void][CanvasLauncher.Windows]::SetForegroundWindow($window)
    return $true
}

$lock = $null
try {
    [void][IO.Directory]::CreateDirectory($target)
    try {
        $lock = [IO.File]::Open((Join-Path $target 'local-launch.lock'), 'OpenOrCreate', 'Write', 'None')
    } catch [IO.IOException] {
        if (($_.Exception.HResult -band 0xffff) -ne 32) { throw }
        if ($Rebuild) { throw '小美画布正在启动，请稍候。' }
        [void][Windows.Forms.MessageBox]::Show('小美画布正在启动，请稍候。', '小美画布')
        exit 0
    }

    do {
        $running = @(Get-Process -Name 'app' -ErrorAction SilentlyContinue | Where-Object { $_.Path -in $release, $debug })
        if (!$running) { break }
        if ($Rebuild) { throw '请保存工作并关闭小美画布后再编译。' }

        $runningRelease = $running | Where-Object Path -EQ $release | Select-Object -First 1
        $message = if ($runningRelease) {
            if (Show-CanvasWindow $runningRelease.Id) { exit 0 }
            '小美画布正在启动或退出，请稍后点「重试」。'
        } else {
            '项目的开发版正在运行。请保存工作并关闭开发版，再点「重试」打开本地构建。'
        }
        if ([Windows.Forms.MessageBox]::Show($message, '小美画布', 'RetryCancel', 'Information') -ne 'Retry') {
            exit 0
        }
    } while ($true)

    # Only rebuild after the previous session has closed.
    $inputsHash = Get-BuildInputsHash
    $currentBuild = Get-BuildReceipt $inputsHash
    $verified = if (Test-Path -LiteralPath $receipt) { [IO.File]::ReadAllText($receipt) }
    $verifiedHash = ([string]$verified).Split(':')[-1]
    $needsBuild = $Rebuild -or !$currentBuild -or $verified -ne $currentBuild

    if ($needsBuild) {
        if (!(Get-Command npm.cmd -ErrorAction SilentlyContinue) -or
            !(Test-Path -LiteralPath (Join-Path $root 'node_modules\@tauri-apps\cli\package.json'))) {
            throw '请先安装 Node.js，并在项目目录执行 npm.cmd ci，再双击启动。'
        }
        $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
        $env:Path = "$cargoBin;$env:Path"
        $env:CARGO_TARGET_DIR = $target
        Save-CanvasRelease $release $verifiedHash

        if ($Rebuild) {
            Push-Location $root
            try {
                npm.cmd run tauri build -- --no-bundle
                $buildExitCode = $LASTEXITCODE
            } finally { Pop-Location }
        } else {
            $buildCommand = '/d /c "title 小美画布 - 正在构建 && npm.cmd run tauri build -- --no-bundle || (pause & exit /b 1)"'
            $build = Start-Process -FilePath $env:ComSpec -ArgumentList $buildCommand -WorkingDirectory $root -WindowStyle Normal -PassThru
            $null = $build.Handle
            $build.WaitForExit()
            $buildExitCode = $build.ExitCode
        }
        if ($buildExitCode -ne 0) { throw '构建失败，请按构建窗口中的错误提示处理后重试。' }

        $builtReceipt = Get-BuildReceipt $inputsHash
        if (!$builtReceipt) { throw '构建完成后找不到本地程序。' }
        if ((Get-BuildInputsHash) -ne $inputsHash) {
            throw '构建期间源码有改动，请再次双击启动以构建最新版本。'
        }
    }

    $appProcess = Start-Process -FilePath $release -WorkingDirectory $root -PassThru
    if (!(Wait-CanvasRelease $release $appProcess)) {
        throw '未能确认小美画布窗口正常响应，已保留所有备份。'
    }
    if ($needsBuild) { [IO.File]::WriteAllText($receipt, $builtReceipt) }
    try {
        Remove-OldCanvasBackups $release $appProcess $verifiedHash
    } catch {
        Write-Warning "旧备份清理未完成，下次启动时重试。$_"
    }
} catch {
    $_ | Out-String | Set-Content -LiteralPath (Join-Path $target 'local-launch.log') -Encoding UTF8 -ErrorAction SilentlyContinue
    Write-Error -ErrorRecord $_ -ErrorAction Continue
    if ($Rebuild) { exit 2 }
    [void][Windows.Forms.MessageBox]::Show($_.Exception.Message, '小美画布启动失败', 'OK', 'Error')
    exit 2
} finally {
    if ($lock) { $lock.Dispose() }
}
