# Overnight chain: calibration ablation (percentile, entropy) -> embeddings -> RQ1 -> RQ2.
# Runs each step in order, stops at the first failure, keeps the laptop awake while running.
#   powershell -ExecutionPolicy Bypass -File D:\FaceRecognition\Research_analysis\run_overnight.ps1
# Status of every step: work\logs\overnight.log   Results: work\results\rq1, rq2

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = Join-Path $PSScriptRoot "..\.venv\Scripts\python.exe"
$logDir = Join-Path $PSScriptRoot "work\logs"
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir "overnight.log"

# Keep the system awake only while this script runs (no permanent power-setting change).
Add-Type -Namespace Win32 -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
[Win32.Power]::SetThreadExecutionState([uint32]"0x80000001") | Out-Null   # ES_CONTINUOUS | ES_SYSTEM_REQUIRED

$sets = @("lfw", "cfp_fp", "agedb_30", "cplfw")
$steps = @(
    @{ name = "quantize percentile"; args = @("scripts/02_quantize.py", "static", "ours_fp32", "ours_int8_pct", "--calib", "calfw", "--n", "512", "--method", "percentile") },
    @{ name = "quantize entropy";    args = @("scripts/02_quantize.py", "static", "ours_fp32", "ours_int8_ent", "--calib", "calfw", "--n", "512", "--method", "entropy") },
    @{ name = "inspect models";      args = @("scripts/00_inspect_models.py") },
    @{ name = "extract embeddings";  args = @("scripts/03_extract.py", "--models", "ours_int8_pct", "ours_int8_ent", "--datasets") + $sets },
    @{ name = "RQ1 threshold drift"; args = @("scripts/04_rq1_threshold_drift.py", "--models", "ours_int8_dyn", "ours_int8_static", "ours_int8_pct", "ours_int8_ent", "--datasets") + $sets },
    @{ name = "RQ2 minmax";          args = @("scripts/05_rq2_cross_precision.py", "--probe", "ours_int8_static", "--datasets") + $sets },
    @{ name = "RQ2 percentile";      args = @("scripts/05_rq2_cross_precision.py", "--probe", "ours_int8_pct", "--datasets") + $sets },
    @{ name = "RQ2 entropy";         args = @("scripts/05_rq2_cross_precision.py", "--probe", "ours_int8_ent", "--datasets") + $sets }
)

function Write-Status($text) {
    $line = "{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $text
    Write-Host "`n=== $line" -ForegroundColor Cyan
    Add-Content -Path $log -Value $line -Encoding utf8
}

try {
    Write-Status "START overnight run ($($steps.Count) steps)"
    $i = 0
    foreach ($s in $steps) {
        $i++
        $t = Get-Date
        Write-Status "step $i/$($steps.Count) BEGIN $($s.name)"
        & $py @($s.args)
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
    [Win32.Power]::SetThreadExecutionState([uint32]"0x80000000") | Out-Null   # back to normal sleep rules
}
