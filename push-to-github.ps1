# ============================================================
# Floaty · 推送到 GitHub 一键脚本
# 右键 → "Run with PowerShell"
# 遇到脚本被禁：先在同一窗口跑 Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
# ============================================================

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath (Split-Path -Parent $MyInvocation.MyCommand.Path)

Write-Host "`n=== 推送到 GitHub ===`n" -ForegroundColor Cyan
Write-Host "仓库：" -NoNewline
git remote get-url origin

Write-Host "`n[Push] git push -u origin main`n" -ForegroundColor Cyan
Write-Host "首次会弹出【Git Credential Manager】要求登录，选 'Sign in with your browser' 用 GitHub 网页授权即可。`n" -ForegroundColor DarkGray

git push -u origin main

if ($LASTEXITCODE -ne 0) {
    Write-Host "`n❌ 推送失败 (exit=$LASTEXITCODE)" -ForegroundColor Red
    Write-Host "常见原因：" -ForegroundColor Yellow
    Write-Host "  · 认证被关了（重跑一次通常会重新弹登录窗口）" -ForegroundColor Yellow
    Write-Host "  · 仓库名 / owner 拼错 → 在 GitHub 网页上核对 URL" -ForegroundColor Yellow
    Write-Host "  · 网络代理问题" -ForegroundColor Yellow
    Read-Host "按回车退出"
    exit $LASTEXITCODE
}

Write-Host "`n✅ 推送成功！仓库地址：" -ForegroundColor Green
git remote get-url origin
Write-Host "`n下一步（可选） · 开启 GitHub Pages 免费在线预览：" -ForegroundColor Cyan
Write-Host "  1. 打开仓库 → Settings → Pages" -ForegroundColor White
Write-Host "  2. Source 选 'Deploy from a branch'，Branch 选 main / (root)，Save" -ForegroundColor White
Write-Host "  3. 稍等 ~1 分钟，访问 https://fff99-ff.github.io/floaty-ai-floating-memo/" -ForegroundColor White
Write-Host ""
Read-Host "按回车退出"