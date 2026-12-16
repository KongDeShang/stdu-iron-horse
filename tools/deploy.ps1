# 一键发布：重新生成部署目录 → 用 coscli 增量同步到腾讯云 COS
# 前置（只需做一次）：
#   1) 安装 coscli 并运行 `coscli config` 填好密钥（见 docs/DEPLOY.md）
#   2) 知道自己的桶名（如 stdu-ironhorse-1250000000）
# 用法：pwsh tools\deploy.ps1 -Bucket stdu-ironhorse-1250000000 [-Endpoint cos.ap-beijing.myqcloud.com]
#   若在 coscli config 里给桶配了别名，直接 -Bucket 别名 即可，不用 -Endpoint
param(
  [Parameter(Mandatory = $true)][string]$Bucket,
  [string]$Endpoint = ''
)

$ErrorActionPreference = 'Stop'
$Out = 'D:\铁大枪战-deploy'
$Snapshot = Join-Path $env:LOCALAPPDATA 'IronHorse\cos-snapshot'
New-Item -ItemType Directory -Path $Snapshot -Force | Out-Null

if (-not (Get-Command coscli -ErrorAction SilentlyContinue)) {
  Write-Host '未检测到 coscli。请先安装并运行 coscli config，见 docs/DEPLOY.md' -ForegroundColor Yellow
  exit 1
}

# 1. 重新生成部署目录
& (Join-Path $PSScriptRoot 'build-deploy.ps1') -Out $Out

# 2. 增量同步：静态资源缓存 7 天；入口页/代码不缓存
$ep = if ($Endpoint) { @('--endpoint', $Endpoint) } else { @() }
$cached = 'Cache-Control:public, max-age=604800'
$fresh  = 'Cache-Control:no-cache'

Write-Host "`n[1/3] 上传 assets/ …" -ForegroundColor Cyan
coscli sync "$Out\assets" "cos://$Bucket/assets/" -r --snapshot-path "$Snapshot" --meta $cached @ep
Write-Host "[2/3] 上传 vendor/ …" -ForegroundColor Cyan
coscli sync "$Out\vendor" "cos://$Bucket/vendor/" -r --snapshot-path "$Snapshot" --meta $cached @ep
Write-Host "[3/3] 上传页面与代码 …" -ForegroundColor Cyan
coscli sync "$Out\" "cos://$Bucket/" -r --exclude 'assets/.*|vendor/.*' --snapshot-path "$Snapshot" --meta $fresh @ep

Write-Host "`n发布完成。静态网站访问节点可在 COS 控制台 → 存储桶 → 基础配置 → 静态网站 查看。" -ForegroundColor Green
