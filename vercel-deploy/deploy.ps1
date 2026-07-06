# ============================================================
# Floaty · Vercel 一键部署脚本
# 右键此文件 → "Run with PowerShell" 即可
# ============================================================

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath (Split-Path -Parent $MyInvocation.MyCommand.Path)

function Assert-LastExit([string]$stage){
    if ($LASTEXITCODE -ne 0) {
        Write-Host "`n❌ $stage 失败 (exit=$LASTEXITCODE)`n" -ForegroundColor Red
        Read-Host "按回车退出"
        exit $LASTEXITCODE
    }
}

Write-Host "`n=== Floaty · 部署到 Vercel ===`n" -ForegroundColor Cyan
Write-Host "当前目录：" (Get-Location) -ForegroundColor DarkGray
Write-Host "站点内容：" -ForegroundColor DarkGray
Get-ChildItem -Recurse -File | Select-Object Name, @{n='KB';e={[math]::Round($_.Length/1KB,1)}}, Directory | Format-Table

Write-Host "`n[1/2] 检查 / 登录 Vercel..." -ForegroundColor Cyan
# 中文注释：如果已登录会立刻返回；未登录时弹浏览器授权
npx --yes vercel@latest login
Assert-LastExit "登录 Vercel"

Write-Host "`n[2/2] 部署（--prod 直接生产环境）" -ForegroundColor Cyan
npx --yes vercel@latest deploy --prod --yes
Assert-LastExit "部署"

Write-Host "`n✅ 部署完成！上方 CLI 输出里的 https://xxx.vercel.app 就是你的正式链接。`n" -ForegroundColor Green
Read-Host "按回车退出"