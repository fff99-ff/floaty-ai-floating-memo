# FloatMemo 浮记

> 记住，不用刻意记住。AI 智能分类的跨端悬浮备忘录，被动触达提醒，基于飞书多维表格云端同步。

FloatMemo 是一款 Chrome 浏览器扩展备忘录系统：在任意网页上通过悬浮球快速记录，AI 自动分类（工作/生活/学习），并支持定时被动提醒。数据通过飞书多维表格实现云端备份与跨端同步。

## 功能特性

- 🪄 **悬浮球记录**：任意网页右下角悬浮球，单击展开侧边面板，快速新增/查看/管理备忘
- 🤖 **AI 智能分类**：基于关键词规则引擎的零 API 本地分类，自动识别工作/生活/学习
- 🔔 **被动触达提醒**：chrome.alarms 定时提醒 + 系统通知，可设置免打扰时段
- 📚 **新标签页**：替换默认新标签页，展示时钟、今日专注卡片、备忘三栏（工作/生活/学习）
- 🔖 **右键收藏**：选中网页文本 → 右键「收藏到 FloatMemo」
- ☁️ **飞书同步**：通过飞书多维表格实现云端备份与跨端数据互通
- 🔄 **自动同步**：定时同步 + 手动刷新 + 离线队列，断网不丢数据

## 目录结构

```
float/
├── README.md               # 项目说明
├── docs/                   # 文档
│   ├── 使用说明.txt        # 用户使用与配置说明
│   └── tech-spec/          # 技术规格文档（floatmemo-tech-spec.html）
├── extension/              # Chrome 扩展源码（Manifest V3）
│   ├── manifest.json       # 扩展配置
│   ├── background.js       # Service Worker：存储、分类、提醒、飞书同步
│   ├── content.js          # 内容脚本：悬浮球 + 侧边面板
│   ├── content.css         # 注入样式
│   ├── popup.html / popup.js       # 工具栏弹窗
│   ├── newtab.html / newtab.js     # 新标签页：时钟、专注、备忘三栏
│   ├── feishu-settings.html / feishu-settings.js  # 飞书连接配置页
│   ├── feishu-api.js       # 飞书 Bitable API 封装（Token、CRUD、搜索）
│   ├── sync-engine.js      # 同步引擎（全量拉取 + 按 memo_id 合并）
│   ├── quotes.js           # 每日语录
│   └── 使用说明.txt        # 扩展内置使用说明
├── miniprogram/            # 微信小程序源码（独立部署，不参与 GitHub 分享）
├── releases/               # 发布包（v1.0 / v2.0 / v3.0 zip）
└── archive/                # 历史版本、旧副本与早期 demo
```

## 安装

1. 打开 Chrome / Edge 浏览器，进入 `chrome://extensions/`（Edge 为 `edge://extensions/`）
2. 开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择 `extension` 文件夹
5. 安装成功，工具栏出现「FM」图标

## 飞书同步配置

FloatMemo 使用飞书多维表格作为云端存储，需要**自行创建**飞书应用与多维表格：

1. 访问 [飞书开放平台](https://open.feishu.cn/app) 创建**企业自建应用**，在「凭证与基础信息」获取 **App ID** 与 **App Secret**
2. 在「权限管理」中开通 `bitable:app` 权限
3. 在飞书首页创建**多维表格**，并添加字段（内容、分类、memo_id、创建时间、更新时间、状态、版本号、已删除等）
4. 复制表格地址中的 **App Token**（`base/` 后的一串字符）与 **Table ID**（`table/` 后 `tbl` 开头字符）
5. 将你的自建应用添加为表格协作者（权限：**可编辑**）
6. 打开扩展的飞书设置页，填入 App ID、App Secret、App Token、Table ID，点击「保存配置」

> ⚠️ 请务必使用自己的飞书配置。仓库中的 App Token / Table ID 为空，未配置时同步功能不可用。

## 技术栈

- Chrome Extension Manifest V3（Service Worker、chrome.storage、chrome.alarms、chrome.notifications）
- 纯原生 JavaScript / CSS（无框架依赖）
- 飞书开放平台 Bitable OpenAPI（tenant_access_token、records CRUD、搜索）
- 同步策略：全量拉取 + 按 memo_id 合并，Last-Write-Wins 冲突解决
- 本地 AI 分类：关键词规则引擎，零 API 调用

## 免责声明

本仓库仅包含代码与文档，不含任何真实的飞书应用凭据或多维表格数据。请自行创建并管理你的飞书配置。
