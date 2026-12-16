# 生成可直接上传到 腾讯云 COS / 阿里云 OSS 的静态网站目录
# 用法：powershell -ExecutionPolicy Bypass -File tools\build-deploy.ps1 [-Out D:\铁大枪战-deploy]
param(
  [string]$Out = 'D:\铁大枪战-deploy'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Recurse -Force }
New-Item -ItemType Directory -Path $Out | Out-Null

# 运行时必需：入口页、样式、源码、Three.js、模型/贴图
$items = @('index.html', 'styles.css', 'src', 'vendor', 'assets')
foreach ($item in $items) {
  $src = Join-Path $Root $item
  Copy-Item -LiteralPath $src -Destination $Out -Recurse
}

# 静态网站 404 回首页（可选）
Copy-Item -LiteralPath (Join-Path $Root 'index.html') -Destination (Join-Path $Out '404.html')

$files = Get-ChildItem -Recurse -File $Out
$mb = [math]::Round((($files | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host ("已生成：{0}" -f $Out)
Write-Host ("文件 {0} 个，共 {1} MB" -f $files.Count, $mb)
Write-Host "下一步：把该目录内全部内容上传到 COS/OSS 存储桶根目录，并把索引文档设为 index.html"
