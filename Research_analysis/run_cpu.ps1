# CPU chain: RQ5 benchmark -> HF upload (unblocks Kaggle RQ4) -> lfw_ids prep -> embeddings -> RQ6.
# Runs each step in order, stops at the first failure, keeps the laptop awake while running.
#   powershell -ExecutionPolicy Bypass -File D:\FaceRecognition\Research_analysis\run_cpu.ps1
# Needs first: LFW identity folders unzipped (Kaggle jessicali9530/lfw-dataset) at $lfw, HF login done.
# Status of every step: work\logs\cpu.log

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = Join-Path $PSScriptRoot "..\.venv\Scripts\python.exe"
$hf = Join-Path $PSScriptRoot "..\.venv\Scripts\huggingface-cli.exe"
$lfw = "D:/data/lfw-dataset/lfw-deepfunneled/lfw-deepfunneled"
$zip = "D:\kaggle_rq4.zip"
$logDir = Join-Path $PSScriptRoot "work\logs"
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir "cpu.log"

foreach ($p in @($lfw, $zip)) {
    if (-not (Test-Path $p)) { Write-Host "Missing: $p  (fix this first, nothing was run)" -ForegroundColor Red; exit 1 }
}

Add-Type -Namespace Win32 -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
[Win32.Power]::SetThreadExecutionState([uint32]"0x80000001") | Out-Null   # ES_CONTINUOUS | ES_SYSTEM_REQUIRED

$steps = @(
    @{ name = "RQ5 benchmark (do not use the laptop)"; exe = $py; args = @("scripts/08_rq5_benchmark.py", "--models", "ours_fp32", "ours_int8_dyn", "ours_int8_static", "ref_mbf_fp32", "--threads", "1", "0", "--runs", "200") },
    @{ name = "HF upload for Kaggle RQ4"; exe = $hf; args = @("upload", "zahir9897/fqa-rq4", $zip, "fqa-rq4.zip", "--repo-type", "dataset", "--private") },
    @{ name = "prepare lfw_ids";         exe = $py; args = @("scripts/01_prepare_data.py", "folder", $lfw, "--name", "lfw_ids", "--min-images", "1") },
    @{ name = "extract lfw_ids";         exe = $py; args = @("scripts/03_extract.py", "--models", "ours_fp32", "ours_int8_dyn", "ours_int8_static", "--datasets", "lfw_ids") },
    @{ name = "RQ6 margin replay";       exe = $py; args = @("scripts/09_rq6_margin_replay.py", "--dataset", "lfw_ids", "--configs", "ours_fp32:ours_fp32", "ours_fp32:ours_int8_dyn", "ours_fp32:ours_int8_static", "ours_int8_static:ours_int8_static") }
)

function Write-Status($text) {
    $line = "{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $text
    Write-Host "`n=== $line" -ForegroundColor Cyan
    Add-Content -Path $log -Value $line -Encoding utf8
}

try {
    Write-Status "START cpu run ($($steps.Count) steps)"
    $i = 0
    foreach ($s in $steps) {
        $i++
        $t = Get-Date
        Write-Status "step $i/$($steps.Count) BEGIN $($s.name)"
        & $s.exe @($s.args)
        $code = $LASTEXITCODE
        $mins = [math]::Round(((Get-Date) - $t).TotalMinutes, 1)
        if ($code -ne 0) {
            Write-Status "step $i/$($steps.Count) FAILED $($s.name) (exit $code, $mins min). Stopping."
            exit $code
        }
        Write-Status "step $i/$($steps.Count) DONE  $($s.name) ($mins min)"
    }
    Write-Status "ALL DONE"
}
finally {
    [Win32.Power]::SetThreadExecutionState([uint32]"0x80000000") | Out-Null
}
