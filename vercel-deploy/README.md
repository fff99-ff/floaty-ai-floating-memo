# Floaty · Vercel 部署包

## 一键部署（推荐）
右键 `deploy.ps1` → **Run with PowerShell**
第一次会弹出浏览器让你登录 Vercel（可以用 GitHub / Google 一键授权）。
之后每次改完文件重跑该脚本即可，Vercel 会自动更新链接。

## 手动 3 行命令
```powershell
cd D:\AI_codex\ai-floating-memo\vercel-deploy
npx --yes vercel@latest login
npx --yes vercel@latest deploy --prod --yes
```

## 站点结构
| 路径 | 内容 |
| ---- | ---- |
| `/` | 🎯 主打：13 页 Cobalt Grid 风格 deck（幻灯片） |
| `/proposal` | 📖 长滚动网页版提案（更适合阅读） |
| `/previews/` | 🎨 三风格候选 title-slide preview（A/B/C） |
| `/previews/01-studio` | Studio 黑底电光黄 |
| `/previews/02-cobalt-grid` | Cobalt Grid（最终选定） |
| `/previews/03-8bit-orbit` | 8-Bit Orbit 像素霓虹 |

## 遇到脚本被禁用 (about_Execution_Policies)
在同一个 PowerShell 里先执行下面这句，仅对当前进程有效：
```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```
