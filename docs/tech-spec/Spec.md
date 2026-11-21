# FloatMemo 浮记 · 技术规格说明（Spec）

> 本文档是 FloatMemo 的唯一现行技术规格。原 `floatmemo-tech-spec.html` 为 2026-08-09 的设计稿，仅作历史留档；实现细节以本文档与代码为准。

## 文档信息

| 项目 | 内容 |
| --- | --- |
| 产品名称 | FloatMemo 浮记 |
| 文档版本 | 3.0 |
| 对应当前代码 | Chrome 扩展 `3.0.0` / 微信小程序当前仓库版本 |
| 最后更新 | 2026-11-19 |
| 维护位置 | `docs/tech-spec/Spec.md` |
| 适用范围 | Chrome/Edge 扩展、微信小程序、飞书多维表格同步协议 |

### 维护约定

1. 任何影响**行为、数据结构、消息协议、飞书字段、配置项、发布流程**的改动，必须在同一次提交中更新本文档对应章节，并在「更新记录」追加一行。
2. 只改代码不改文档，视为改动未完成。
3. 文档中的字段名、存储键、消息 action、错误码必须与代码逐字一致。
4. 设计稿 `floatmemo-tech-spec.html` 不再更新；如与本文档冲突，以本文档为准。

---

## 目录

1. [产品概述](#1-产品概述)
2. [整体架构](#2-整体架构)
3. [飞书侧配置](#3-飞书侧配置)
4. [数据模型](#4-数据模型)
5. [Chrome 扩展实现](#5-chrome-扩展实现)
6. [微信小程序实现](#6-微信小程序实现)
7. [同步协议](#7-同步协议)
8. [飞书 API 调用清单](#8-飞书-api-调用清单)
9. [安全说明](#9-安全说明)
10. [版本与发布](#10-版本与发布)
11. [已知问题与约束](#11-已知问题与约束)
12. [更新记录](#12-更新记录)
13. [附录：关键文件索引](#13-附录关键文件索引)

---

## 1. 产品概述

### 1.1 背景

FloatMemo 最初是纯本地 Chrome 扩展：悬浮球记录、本地关键词分类、智能提醒、新标签页三栏展示，数据存于 `chrome.storage.local` 与 `chrome.storage.sync`。存在两个痛点：

- 手机端无法记录和查看，脱离电脑后不可用。
- 浏览器账号同步受延迟与配额限制（`chrome.storage.sync` 单键 8KB、总量 100KB），且无法在浏览器之外访问。

### 1.2 目标

| 目标 | 说明 |
| --- | --- |
| 飞书多维表格作为云端存储 | 备忘持久化到飞书 Bitable，扩展与小程序共用同一份数据 |
| 手机端可用 | 微信小程序实现记录、查看、完成、删除、排序、改分类 |
| 零持续费用 | 不引入服务器/Serverless；飞书自建应用与个人小程序免费额度内运行 |
| 个人自用 | 客户端直连飞书 API，不做公开分发，密钥风险可接受 |
| 本地优先 | 扩展端所有操作先写本地，断网不丢数据，联网后补偿同步 |

### 1.3 非目标

- 不提供多人协作、账号体系与权限管理。
- 不提供字段级合并或服务端冲突仲裁。
- 不保证小程序离线写入；小程序断网时写操作直接失败并提示。

### 1.4 约束

| 约束 | 说明 |
| --- | --- |
| 费用 | 零持续费用，不使用 Serverless / 云服务器 |
| 架构 | 方案 A：客户端直连飞书开放平台，无中间层 |
| 飞书限制 | API 约 50 次/秒；单表 20,000 条；单次批量 500 条；Token 有效期 2 小时 |
| 微信限制 | 个人主体小程序；request 合法域名需配置 `https://open.feishu.cn` |
| 数据规模 | 扩展本地备忘写入时截断为 200 条；小程序单次拉取上限 500 条 |

---

## 2. 整体架构

```mermaid
flowchart LR
    subgraph Client["客户端"]
        A["Chrome/Edge 扩展<br/>悬浮球 · 新标签页 · 弹窗"]
        B["微信小程序<br/>备忘 / 记一笔 / 设置"]
    end
    subgraph Feishu["飞书（免费）"]
        C["开放平台 API<br/>Bitable v1"]
        D[("多维表格<br/>FloatMemo 备忘数据")]
    end
    A -- "HTTPS REST<br/>CRUD + 全量拉取" --> C
    B -- "HTTPS REST<br/>CRUD + 全量拉取" --> C
    C --> D
    E["飞书 App"] -.->|"原生查看 / 编辑"| D
```

### 2.1 架构决策

- **无中间层**：两端各自持有飞书应用凭证并直连 API。个人自用场景下，换取零运维与零费用。
- **飞书既是存储也是管理界面**：可直接在飞书 App / 网页端筛选、编辑、删除记录。
- **扩展本地优先，小程序直写云端**：扩展有离线队列；小程序每次写操作直接调用飞书 API，失败即提示，不做本地队列。

### 2.2 运行时模块依赖

```mermaid
flowchart TD
    subgraph Extension["Chrome 扩展（Manifest V3）"]
        BG["background.js<br/>Service Worker"]
        FA["feishu-api.js"]
        SE["sync-engine.js"]
        SS["sync-status.js"]
        CT["content.js / content.css"]
        NT["newtab.js"]
        PP["popup.js"]
        FS["feishu-settings.js"]
        DBG["debug.js"]
    end
    BG --> FA
    BG --> SE
    SE --> FA
    CT --> SS
    NT --> BG
    PP --> BG
    FS --> BG
    DBG --> BG
```

`background.js` 通过 `importScripts('feishu-api.js', 'sync-engine.js')` 加载同步模块；内容脚本注入顺序为 `sync-status.js` → `content.js`。

---

## 3. 飞书侧配置

### 3.1 创建自建应用

1. 登录 [飞书开放平台](https://open.feishu.cn/app)，创建「企业自建应用」。
2. 在「凭证与基础信息」获取 **App ID**（`cli_` 开头）与 **App Secret**。
3. 在「权限管理」开通 `bitable:app`（查看、评论、编辑和管理多维表格）。
4. 如需机器人能力可添加，但当前功能不依赖回调地址。

### 3.2 创建多维表格

1. 在飞书云空间新建多维表格，例如「FloatMemo 备忘数据」。
2. 从 URL 提取 **App Token**（`/base/` 之后的部分）。
3. 进入数据表，提取 **Table ID**（`tbl` 开头）。
4. 在表格「分享 / 添加文档应用」中，把自建应用添加为协作者，权限选 **可编辑**。

> 关键：未把应用加为协作者时，API 返回 `91403`（或 `1254003` / `1254004`）权限错误，代码会提示去表格添加协作者。

### 3.3 字段配置

多维表格字段必须与代码使用的中文字段名一致（见第 4 章）。扩展与小程序在同步时会自动检查并创建 `排序号`（数字）字段；若该字段被建成了单选等错误类型，会自动删除并重建为数字字段。

> 注意：自动建字段/删字段要求应用具备可编辑权限；权限不足时同步会中止并返回明确错误，不会静默继续。

### 3.4 视图建议

| 视图 | 筛选/排序 |
| --- | --- |
| 全部备忘 | 按 `创建时间` 倒序 |
| 今日待办 | `状态 = 待办` 且 `提醒时间 <= 今天` |
| 工作 / 生活 / 学习 | 按 `分类` 筛选 |
| 已完成 | `状态 = 已完成` |
| 学习复习 | `分类 = 学习` 且 `已归档 = false`，按 `复习序号` 排序 |

### 3.5 配置入口

- 扩展：弹窗底部「飞书同步」→ `feishu-settings.html`；或悬浮面板设置中的「飞书同步设置」。
- 小程序：底部「设置」页填写 App ID / App Secret，App Token / Table ID 使用存储值或代码内默认值。

---

## 4. 数据模型

### 4.1 飞书多维表格字段（现行）

| 字段名 | 建议类型 | 本地属性 | 说明 |
| --- | --- | --- | --- |
| `memo_id` | 单行文本 | `id` | 主键，客户端生成的毫秒时间戳 |
| `内容` | 多行文本 | `text` | 最长 100 字（扩展写入时截断） |
| `分类` | 单选 | `category` | `工作` / `生活` / `学习` |
| `状态` | 单选 | `completed` | `待办` / `已完成` |
| `来源URL` | 超链接 | `url` | 可选，学习收藏链接 |
| `提醒时间` | 日期 | `remind` | 毫秒时间戳，可选 |
| `创建时间` | 日期 | `created` | 毫秒时间戳 |
| `更新时间` | 日期 | — | 每次写入刷新为 `Date.now()` |
| `来源` | 单选 | — | `扩展` / `小程序` / `飞书` |
| `复习序号` | 数字 | `fibIndex` | 斐波那契复习进度索引 |
| `最后查看` | 日期 | `lastOpened` | 毫秒时间戳，可选 |
| `已归档` | 复选框 | `archived` | 过期学习链接自动归档 |
| `已删除` | 复选框 | `deleted` | 软删除标记，同步删除依据 |
| `版本号` | 数字 | `version` | 每次写入 `version + 1`，冲突判定 |
| `排序号` | 数字 | `sortOrder` | 三组排序协议，见 4.3 |

> 实现差异：早期设计稿使用 `content`、`category`、`status` 等英文字段名，现行代码统一使用上述中文字段名。字段名必须逐字一致，否则返回 `1254045`。

### 4.2 本地备忘对象（扩展 `memos` 数组元素）

```js
{
  id: 1691234567890,        // 毫秒时间戳，主键
  text: "周五下午团队周会",  // ≤ 100 字
  category: "work",         // work | life | learn
  url: null,                // 可选来源链接
  remind: null,             // 毫秒时间戳，可选
  created: 1691234567890,
  completed: false,
  completedAt: null,        // 完成时间，可选
  lastOpened: null,
  fibIndex: 0,              // 斐波那契复习索引
  archived: false,
  version: 3,               // 本地版本号
  sortOrder: -1691234567    // 排序号
}
```

飞书记录转本地时额外带 `_feishuRecordId`（扩展）或 `_recordId`（小程序），用于更新/删除。

### 4.3 排序号协议

排序号由三组构成，`sortMemos()` 在两端保持同一实现：

| 分组 | `sortOrder` | 排序规则 | 用途 |
| --- | --- | --- | --- |
| 组 0 | `< 0` | 升序（越负越靠前） | 新记录：取 `-Math.floor(Date.now()/1000)`，永远排最前 |
| 组 1 | `1..N` | 升序 | 用户拖拽后的自定义顺序 |
| 组 2 | `0` | 按 `created` 倒序 | 历史记录，未参与排序的兜底 |

拖拽排序时只对**当前视图内**的记录重新分配 `1..N`，其余记录保留原值；随后逐条入队更新飞书 `排序号`。

### 4.4 ID 映射

- 本地主键是 `memo_id`（时间戳），飞书 `record_id` 由系统生成，无法自定义。
- 扩展维护 `feishu_id_map`（`memoId → recordId`）：
  - 新增成功：写入映射。
  - 更新/删除：优先查映射；缺失时按 `memo_id` 搜索飞书记录补齐。
  - 远端软删除：清理映射。
- 小程序不维护映射表，直接从拉取结果中拿到 `_recordId` 并随记录使用。

### 4.5 数据约束

| 项 | 值 | 说明 |
| --- | --- | --- |
| 扩展本地条数 | 200 | `saveMemo` 写入 `memos.slice(0, 200)`；导入同样限制 200 |
| 单表记录数 | 20,000 | 飞书上限，`fetchAll` 达到上限即停止翻页 |
| 小程序单次拉取 | 500 | `fetchAllMemos` 的翻页保护上限 |
| 文本长度 | 100 字 | 扩展保存时截断；小程序未截断 |

---

## 5. Chrome 扩展实现

### 5.1 Manifest 与权限

| 项 | 值 |
| --- | --- |
| Manifest | V3 |
| 版本 | `3.0.0` |
| 权限 | `storage`、`activeTab`、`contextMenus`、`alarms`、`notifications` |
| 主机权限 | `<all_urls>`、`https://open.feishu.cn/*` |
| 背景 | `background.js`（Service Worker） |
| 内容脚本 | `sync-status.js`、`content.js`，样式 `content.css`，`document_end` |
| 新标签页 | 覆盖为 `newtab.html` |
| 快捷键 | `Ctrl+Shift+F` → `toggle_floatmemo` |

> `content.css` 通过 manifest 的 `content_scripts.css` 注入；`quotes.js` 仅被 `newtab.html` 引入，当前未参与数据渲染。

### 5.2 存储键

| 键 | 存储位置 | 内容 |
| --- | --- | --- |
| `memos` | `local` + `sync` | 备忘数组；读取时优先 `sync`，写入时双写，`sync` 失败降级为仅本地 |
| `settings` | `local` + `sync` | 提醒/主题/免打扰/归档配置 |
| `feishu_config` | `local` | `appId`、`appSecret`、`appToken`、`tableId` |
| `sync_queue` | `local` | 待推送操作队列 |
| `last_sync_time` | `local` | 最近一次成功同步时间，仅用于展示，不再作为拉取过滤条件 |
| `sync_status` | `local` | 状态快照（供 UI 读取） |
| `feishu_id_map` | `local` | `memoId → recordId` 映射 |

Service Worker 会频繁休眠重启，所有同步配置与状态一律从 `chrome.storage.local` 现读，不依赖内存常驻。

### 5.3 默认设置

```js
{
  floatBallPosition: 'bottom-right',
  floatBallVisible: true,
  theme: 'neon',
  autoClassify: true,
  personality: 'balanced',   // quiet | balanced | aggressive
  timeSlots: {
    work:  { start: 9,  end: 18, weekend: false },
    life:  { start: 7,  end: 9,  weekend: true, eveningStart: 18, eveningEnd: 21 },
    learn: { start: 20, end: 23, weekend: true }
  },
  doNotDisturb: { enabled: false, start: '23:00', end: '08:00' },
  fibonacciReview: true,
  autoArchive: 30
}
```

### 5.4 功能模块

#### 5.4.1 悬浮球与侧边面板（`content.js`）

- 任意网页右下角悬浮球，可拖拽并松手吸附屏幕边缘。
- 单击展开/收起侧边面板；快捷键 `Ctrl+Shift+F` 由 background 转发 `TOGGLE_PANEL`。
- 面板包含：分类标签（全部/工作/生活/学习）、快速输入、备忘列表、设置视图、主题切换、同步状态栏。
- 单条备忘能力：
  - 打勾完成 / 取消完成；
  - 双击文本内联编辑（保存 `UPDATE_MEMO`）；
  - 点击分类标签弹出气泡选择器改分类；
  - 设置提醒（`SET_REMIND`）；
  - 删除（`DELETE_MEMO`）；
  - 长按拖拽调整顺序（`REORDER_MEMOS`）。
- 列表渲染**不截断**；空列表显示「暂无备忘，开始记录吧」。
- 主题日间/夜间切换即时生效。

#### 5.4.2 新标签页（`newtab.html` + `newtab.js`）

- 搜索引擎：Chrome 用 Google，Edge 用 Bing；输入以 `http` 开头则直接跳转。
- 实时时钟、日期、按时段问候语。
- 快速记录栏，与悬浮面板数据同源。
- 工作 / 生活 / 学习三栏，每栏支持：
  - `+` 按钮内联添加，分类固定；
  - 打勾完成、删除；
  - 双击标题内联编辑；
  - 点击分类标签弹出选择器改分类；
  - 同栏拖拽重排；
  - 跨栏拖拽：投放到目标卡片即更改分类（卡片级投放区，空栏也可接收）。
- 三栏均全量渲染，不按条数截断。
- 跨栏拖拽实现要点：所有可投放卡片与条目必须调用 `preventDefault()`，否则浏览器不认为目标是合法投放区；目标高亮在卡片级处理，避免子元素移动导致闪烁。

#### 5.4.3 工具栏弹窗（`popup.html` + `popup.js`）

- 三张分类统计卡片，显示未完成/未归档数量，点击可筛选。
- 快速添加、打勾完成、双击编辑、点击标签改分类、拖拽排序、删除。
- 主题切换、同步状态栏、飞书同步入口。
- 列表为摘要视图：**最多显示 8 条**（未归档、按当前筛选）。

#### 5.4.4 飞书设置页（`feishu-settings.html` + `feishu-settings.js`）

- 展示同步状态、最近同步时间、待同步条数。
- 按钮：`立即同步`、`首次全量推送`、`同步诊断`（打开 `debug.html`）。
- 表单：App ID（`cli_` 开头）、App Secret、App Token、Table ID；保存与测试连接。
- 保存配置**不会自动触发全量推送**，避免 Token 获取失败时页面长时间卡住；用户确认连接成功后手动点击「首次全量推送」。
- 测试连接会先临时保存当前输入，再调用 `TEST_FEISHU_CONNECTION`。

#### 5.4.5 诊断页（`debug.html` + `debug.js`）

- 通过 `DEBUG_IS_CONFIGURED` 输出：
  - 初始化前后的配置状态；
  - `feishu_config` 原始存储（App ID 截断、Secret 仅显示是否存在）；
  - 是否 `isConfigured`。
- 用于排查 Service Worker 重启后配置丢失、Token 获取失败等问题。

### 5.5 消息协议（background action）

| Action | 功能 |
| --- | --- |
| `GET_MEMOS` | 读取并按 `sortMemos` 排序返回全部备忘 |
| `SAVE_MEMO` | 新增备忘（可选强制分类），自动入队同步 |
| `UPDATE_MEMO` | 更新文本或分类，入队同步 |
| `DELETE_MEMO` | 物理删除本地记录，入队软删除 |
| `TOGGLE_COMPLETE` | 切换完成状态，完成时清除提醒，入队同步 |
| `SET_REMIND` | 设置手动提醒时间并创建 `remind_<id>` 定时器 |
| `MARK_OPENED` | 记录打开时间并重置斐波那契索引 |
| `REORDER_MEMOS` | 按 `orderedIds` 重排并分配排序号，逐条入队 |
| `GET_SETTINGS` / `SAVE_SETTINGS` | 读取/保存设置；保存后重排全部智能提醒 |
| `EXPORT_DATA` | 导出 `{version, exportTime, memos, settings}` JSON |
| `IMPORT_DATA` | 校验并替换本地数据，最多 200 条，随后重排提醒 |
| `SYNC_NOW` | 立即执行一次同步 |
| `GET_SYNC_STATUS` | 返回状态、最近同步时间、错误、待同步数、是否已配置 |
| `SAVE_FEISHU_CONFIG` | 仅保存配置，不触发全量推送 |
| `GET_FEISHU_CONFIG` | 读取配置 |
| `TEST_FEISHU_CONNECTION` | 获取 Token 并查询 1 条记录验证连通性 |
| `FIRST_FULL_SYNC` | 首次全量推送本地备忘 |
| `DEBUG_IS_CONFIGURED` | 输出诊断信息 |
| `OPEN_FEISHU_SETTINGS` | 新标签打开飞书设置页 |

另有 background → content 的 `REFRESH_MEMOS`、`TOGGLE_PANEL`、`SYNC_STATUS_UPDATE`。

### 5.6 本地分类

关键词规则引擎，零 API：

| 分类 | 关键词示例 |
| --- | --- |
| `work` | 会议、评审、报告、项目、周会、需求、客户、上线、部署、deadline、汇报、KPI、OKR、邮件、文档 |
| `life` | 买、缴费、水电、快递、超市、做饭、运动、牙科、医院、取、预约、打扫、聚餐、生日、电影 |
| `learn` | 教程、学习、笔记、收藏、阅读、课程、书、入门、实战、指南、链接、视频、文章、知识、技能 |

规则：带 URL 且文本不含「会议/评审/报告/项目」时直接判为 `learn`；否则统计命中次数取最高；全为 0 时默认 `work`。

小程序使用更长的关键词表（见 `miniprogram/utils/classify.js`），算法一致。

### 5.7 提醒引擎

| 机制 | 实现 |
| --- | --- |
| 工作备忘 | 调度到下一个工作时段的 `start`（默认 9:00，跳过周末） |
| 生活备忘 | 早间 7–9 点 / 晚间 18–21 点两段 |
| 学习链接 | 斐波那契 `1,2,3,5,8,13,21` 天，默认学习时段起点（20:00） |
| 性格 | `quiet` 延迟 ×2；`aggressive` 延迟 ×0.5；`balanced` 不变 |
| 免打扰 | 命中时段则不创建提醒；已触发的提醒顺延到免打扰结束后 5 分钟 |
| 手动提醒 | `remind_<id>`，支持「15分钟后 / 1小时后 / 今天 18:00 / 明天 9:00」 |
| 定时扫描 | `daily_scan` 每 6 小时，把超过 `autoArchive` 天未打开的学习链接置为归档 |
| 复习推进 | 学习提醒触发后 `fibIndex + 1` 并安排下一次；打开链接后索引归零 |

通知按钮「打开链接」仅在浏览器支持 `chrome.notifications.Buttons` 时添加（Edge 兼容保护）。

### 5.8 备份与恢复

- 导出：`EXPORT_DATA` 生成 `floatmemo-backup-YYYYMMDD.json`。
- 导入：`IMPORT_DATA` 校验 `memos` 为数组，替换本地数据并重排提醒，最多 200 条。
- 导入不做字段级校验，仅做结构与数量限制。

---

## 6. 微信小程序实现

### 6.1 技术形态

| 项 | 选择 |
| --- | --- |
| 框架 | 原生微信小程序 |
| 页面 | `pages/index`（备忘）、`pages/add`（记一笔）、`pages/settings`（设置） |
| 导航 | 自定义 tabBar：备忘 / 记一笔 / 设置 |
| 主题 | 暖色系，`app.wxss` 统一 |
| 网络 | `wx.request` 直连飞书 |
| 本地存储 | `wx.setStorageSync` 保存配置与 Token |
| 语音 | 可选：`requirePlugin('WechatSI')`，插件不可用时自动降级为纯文本 |

### 6.2 配置存储

| 键 | 说明 |
| --- | --- |
| `fs_appId` | 飞书 App ID，须以 `cli_` 开头 |
| `fs_appSecret` | 飞书 App Secret |
| `fs_appToken` | 多维表格 App Token；为空时回退代码内默认值 |
| `fs_tableId` | 数据表 Table ID；为空时回退代码内默认值 |

> Token 仅缓存在小程序运行时内存中，不落盘。

> 小程序代码内含默认 App Token / Table ID（`utils/feishu.js` 顶部常量）。设置页可编辑全部四项配置；App Token / Table ID 留空时回退到默认值。

### 6.3 页面能力

#### 首页

- 顶部同步状态文案、分类 Tab（全部/工作/生活/学习）。
- `onShow` 自动拉取一次；页面停留期间每 60 秒静默同步。
- 下拉刷新；手动刷新会显示 Toast。
- 备忘卡片：
  - 打勾完成 / 恢复（写 `状态` + `更新时间`）；
  - 点击分类标签循环切换 `工作 → 生活 → 学习`；
  - 删除：确认后软删除（`已删除 = true`）；
  - 长按 350ms 激活拖拽，上下移动约 110px 换位，松手保存排序。
- 拖拽排序：视图内重新分配 `sortOrder = 1..N`，逐条 `updateRecord` 写入 `排序号` 与 `更新时间`；不做批量接口。
- 所有列表为全量渲染，不截断。

#### 记一笔

- 输入时实时本地分类。
- 点击分类标签循环切换。
- 保存：`sortOrder = -Math.floor(now/1000)`，直接 `createRecord`，成功后插入 `globalData.memos` 顶部并返回首页。
- 语音：插件存在时支持识别，失败/未安装时隐藏或降级，不影响文本保存。

#### 设置

- 表单包含 App ID、App Secret、App Token、Table ID 四项，支持逐项清空。
- 校验 App ID 以 `cli_` 开头、App Secret 非空。
- 保存到本地存储后立即生效；测试连接会先保存再请求 Token 并拉取 1 条记录。

### 6.4 网络与域名

- 在微信公众平台「开发管理 → 服务器域名 → request 合法域名」添加 `https://open.feishu.cn`。
- 个人主体小程序无法添加「IT 科技」类目，因此无法使用官方同声传译插件；代码以 `try/catch` 可选加载，避免缺少插件时编译/运行报错。

### 6.5 同步行为差异

| 能力 | 扩展 | 小程序 |
| --- | --- | --- |
| 写操作 | 本地立即生效 + 离线队列 | 直接调用飞书 API |
| 断网 | 入队，联网后补偿 | 操作失败并 Toast |
| 自动同步 | 2 分钟（`chrome.alarms`） | 60 秒（`setInterval`，仅前台） |
| 拉取范围 | 全量（含已删除） | 全量（过滤已删除） |
| 条数上限 | 单表 20,000 | 单次 500 |
| 排序 | 全量重排后入队 | 直接逐条更新 `排序号` |

---

## 7. 同步协议

### 7.1 设计变更说明

早期设计采用 `updated_at > last_sync_time` 的增量拉取。实际运行发现：小程序/飞书端写入的记录若更新时间早于本机 `lastSyncTime`，会被永久漏拉。

现行协议改为：

- **推送**：只推送本地 `sync_queue`。
- **拉取**：每次同步**全量拉取**（含 `已删除` 记录），按 `memo_id` 合并。
- `last_sync_time` 只用于 UI 展示，不再参与筛选。

### 7.2 同步流程

```mermaid
flowchart TD
    Start([触发同步]) --> Lock{已有同步进行中?}
    Lock -- 是 --> Wait[最多等待 20 秒]
    Wait --> Lock2{仍在进行?}
    Lock2 -- 是 --> Skip([跳过本轮])
    Lock2 -- 否 --> LoadCfg
    Lock -- 否 --> LoadCfg[从 storage 重载飞书配置]
    LoadCfg --> Config{配置完整?}
    Config -- 否 --> Err1[状态: error 飞书未配置]
    Config -- 是 --> Online{在线?}
    Online -- 否 --> Err2[状态: offline]
    Online -- 是 --> Field[ensureSortField]
    Field --> Push[Step 1 推送 sync_queue]
    Push --> Pull[Step 2 全量拉取并合并]
    Pull --> SaveTime[更新 last_sync_time]
    SaveTime --> KeepFail[仅保留失败队列项]
    KeepFail --> Status{有失败?}
    Status -- 是 --> Err3[状态: error，保留失败项]
    Status -- 否 --> OK[状态: synced]
    Err3 --> End([结束])
    OK --> End
    Err1 --> End
    Err2 --> End
    Skip --> End
```

### 7.3 入队与合并规则

写操作入队前先做同 `memoId` 合并：

| 已有队列项 | 新操作 | 结果 |
| --- | --- | --- |
| 无 | create/update/delete | 追加 |
| create | update | 合并为 create，字段更新为最新 |
| create | delete | 直接移除队列项（尚未上云，无需同步） |
| update | update | 合并为一条 update |
| update | delete | 升级为 delete |
| delete | update | 追加（按新操作处理） |

入队后 2 秒防抖自动同步，避免连续输入造成频繁请求。

### 7.4 推送规则

| 操作 | 行为 |
| --- | --- |
| `create` | `POST records`，成功后写 `feishu_id_map` |
| `update` | 查映射 → 未命中按 `memo_id` 搜索 → 命中则 `PUT`；仍不存在则降级为创建 |
| `delete` | 查映射/搜索后软删除 `已删除 = true`，并删除映射 |

- 单条失败不中断整体同步；失败项保留在队列，成功的清空。
- 推送完成后无论是否有失败，都会继续拉取，保证本地能拿到远端最新状态。

### 7.5 拉取与合并规则

拉取 `fetchAll(100, true)`（含已删除），逐条按 `memo_id` 对照本地：

| 本地状态 | 远端状态 | 处理 |
| --- | --- | --- |
| 不存在 | 未删除 | 作为新记录加入，最后插到列表顶部 |
| 不存在 | 已删除 | 不新增，清理映射 |
| 存在 | 已删除 | 从本地移除，清理映射 |
| 存在 | `远端版本 >= 本地版本` | 远端覆盖本地（Last Write Wins） |
| 存在 | `远端版本 < 本地版本` | 保留本地，记录一次冲突；下次推送覆盖远端 |

合并后统一调用 `sortMemos()` 排序：新记录（`sortOrder < 0`）最前，其次拖拽顺序 `1..N`，最后 `sortOrder = 0` 按创建时间倒序。

### 7.6 冲突策略

采用 **Last Write Wins**：

- 每次写入 `版本号 = 本地 version + 1`。
- 同步比较 `版本号`，大者覆盖小者。
- 版本相同视为远端有效（`>=`）。
- 个人自用场景下多端同时编辑概率极低，不做字段级合并。

### 7.7 首次全量推送

1. 读取 `local.memos`；为空时尝试从 `sync.memos` 复制到本地。
2. 若仍为空，返回「本地没有备忘数据」。
3. 先拉取飞书已有记录，按 `memo_id` 去重，只创建缺失项。
4. 每 500 条一批调用 `batch_create`；批次失败时降级为逐条创建。
5. 写入映射、`last_sync_time`，清空队列。
6. 全部已存在时直接标记 `synced`，不重复创建。

### 7.8 同步状态机

```mermaid
stateDiagram-v2
    [*] --> 未配置
    [*] --> 离线
    未配置 --> 待同步 : 保存配置后产生变更
    离线 --> 待同步 : 本地变更 / 网络恢复
    待同步 --> 同步中 : 定时 / 手动 / 入队防抖
    待同步 --> 待同步 : 新增变更
    同步中 --> 已同步 : 全部成功
    同步中 --> 同步失败 : 网络/API/字段错误
    同步失败 --> 待同步 : 重试或新增变更
    已同步 --> 待同步 : 本地变更
    已同步 --> 同步中 : 定时触发
```

状态值：`offline`、`pending`、`syncing`、`synced`、`error`；UI 额外识别 `unconfigured`（未配置）。

### 7.9 并发与容错

| 场景 | 处理 |
| --- | --- |
| 同步并发 | `_syncing` 锁；后到请求最多等待 20 秒，仍占用则跳过 |
| Service Worker 重启 | 每次同步前 `reloadConfig()`，从 storage 重新读取配置并清空 Token 缓存 |
| 网络超时 | 单请求 15 秒超时 |
| 限流/服务端错误 | HTTP 429 / 5xx 自动重试 2 次，退避 1 秒、3 秒 |
| 网络异常 | `AbortError` / `TypeError` 重试；其他错误直接抛出 |
| 排序号字段 | 同步前 `ensureSortField()`；字段缺失自动创建，类型错误自动重建；失败则中止并提示 |
| 部分失败 | 只保留失败队列项，成功项清除 |

---

## 8. 飞书 API 调用清单

基础地址：`https://open.feishu.cn/open-apis`

### 8.1 端点

| 功能 | 方法 | 端点 | 备注 |
| --- | --- | --- | --- |
| 获取 Token | POST | `/auth/v3/tenant_access_token/internal` | 缓存至过期前 5 分钟 |
| 新增记录 | POST | `/bitable/v1/apps/:app_token/tables/:table_id/records` | 单条 |
| 查询记录 | GET | `/bitable/v1/apps/:app_token/tables/:table_id/records` | 分页 `page_size` / `page_token` |
| 搜索记录 | POST | `/bitable/v1/apps/:app_token/tables/:table_id/records/search` | 条件筛选、排序 |
| 更新记录 | PUT | `/bitable/v1/apps/:app_token/tables/:table_id/records/:record_id` | 全字段写入 |
| 删除记录 | DELETE | `/bitable/v1/apps/:app_token/tables/:table_id/records/:record_id` | 代码未使用 |
| 批量新增 | POST | `.../records/batch_create` | 首次全量推送，500/批 |
| 批量更新 | POST | `.../records/batch_update` | 已封装，当前未使用 |
| 列出字段 | GET | `/bitable/v1/apps/:app_token/tables/:table_id/fields` | 排序号检查 |
| 新增字段 | POST | `/bitable/v1/apps/:app_token/tables/:table_id/fields` | 自动创建 `排序号` |
| 删除字段 | DELETE | `/bitable/v1/apps/:app_token/tables/:table_id/fields/:field_id` | 类型错误时重建 |

### 8.2 频率与限制

| 项 | 上限 | 影响 |
| --- | --- | --- |
| API 频率 | 约 50 次/秒 | 备忘场景远低于上限 |
| 单表记录 | 20,000 | `fetchAll` 达到即停止 |
| 单次批量 | 500 | 首次推送分批 |
| Token 有效期 | 2 小时 | 提前 5 分钟刷新 |
| 并发写 | 不支持 | 队列串行推送 |

### 8.3 错误码映射

| 错误码 | 含义与提示 |
| --- | --- |
| `10003` | App ID 或 App Secret 不正确 |
| `10014` / `10015` | 应用不存在或已停用 |
| `91403` / `1254003` / `1254004` | 应用无权访问多维表格：把应用加为协作者并给「可编辑」 |
| `99991672` / `99991679` | 缺少 `bitable:app` 权限 |
| `1254001` / `1254002` | 多维表格或数据表不存在，检查 App Token / Table ID |
| `1254015` | 字段值类型不匹配 |
| `1254045` | 字段名不匹配 |
| `1254060` | 文本字段格式错误 |
| `1254061` | 数字字段格式错误 |
| `1254062` | 单选字段格式错误 |
| `1254063` | 多选字段格式错误 |
| `1254064` | 日期字段格式错误，必须是毫秒时间戳 |
| `1254065` | 复选框字段格式错误 |
| `1254068` | 超链接字段格式错误 |

日期字段（`创建时间`、`更新时间`、`提醒时间`、`最后查看`）必须传**毫秒时间戳数字**，不能传 `"YYYY-MM-DD HH:mm:ss"` 字符串。

---

## 9. 安全说明

### 9.1 密钥存放

| 端 | 存放方式 |
| --- | --- |
| 扩展 | `chrome.storage.local` 的 `feishu_config`，不硬编码 |
| 小程序 | App ID / Secret 在 `wx.setStorageSync`；代码内仅含 App Token / Table ID 默认值 |

### 9.2 风险评估

| 风险 | 级别 | 缓解 |
| --- | --- | --- |
| 本地密钥被他人读取 | 中 | 个人设备自用；不公开分发扩展 |
| Secret 泄露 | 低 | 飞书开放平台可随时重置 Secret |
| 云端数据被篡改 | 低 | 表格仅本人及应用可访问；权限最小化 |
| 小程序反编译获取 Token | 低 | 仅表格级 Token，可通过重置 Secret 失效 |

### 9.3 使用边界

- 当前架构不适合分享给他人使用；如需多人使用，应迁移到带服务端的方案，把密钥移出客户端。
- 不建议把同一套飞书应用凭证用于公开仓库；仓库中不应提交真实 Secret。

---

## 10. 版本与发布

### 10.1 版本

| 版本 | 发布包 | 说明 |
| --- | --- | --- |
| v1.0 | `releases/FloatMemo-Extension-v1.0.zip` | 早期本地版 |
| v2.0 | `releases/FloatMemo-Extension-v2.0.zip` | 观望/提醒能力完善 |
| v3.0 | `releases/FloatMemo-Extension-v3.0.zip` | 飞书同步 + 小程序联调版本 |

- Manifest 版本号：`3.0.0`。
- 无构建流程，发布包由 `extension/` 目录直接压缩。
- 小程序独立部署，不进入扩展发布包。

### 10.2 目录结构

```text
float/
├── README.md
├── docs/
│   ├── 使用说明.txt
│   └── tech-spec/
│       ├── Spec.md                 # 本文档（唯一现行规格）
│       └── floatmemo-tech-spec.html # 历史设计稿
├── extension/                      # Chrome 扩展源码
├── miniprogram/                    # 微信小程序源码
├── releases/                       # 发布包
└── archive/                        # 历史版本与 demo
```

### 10.3 安装（扩展）

1. 打开 `chrome://extensions/` 或 `edge://extensions/`。
2. 开启「开发者模式」。
3. 「加载已解压的扩展程序」选择 `extension/`。
4. 首次安装会写入 5 条示例备忘与默认设置。

---

## 11. 已知问题与约束

| 编号 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| K1 | `EXPORT_DATA` 使用 `chrome.downloads.download`，但 manifest 未声明 `downloads` 权限 | 导出备份可能直接失败 | 补 `downloads` 权限，或改用 `<a download>` |
| K2 | 弹窗列表最多显示 8 条 | 与侧栏/新标签页「全量渲染」不一致，可能看不到更多记录 | 产品上明确为摘要视图，或移除截断 |
| K3 | 扩展本地只保留 200 条 | 超出后最旧记录被丢弃（已同步到飞书的仍可拉回，但本地会被再次截断） | 明确容量策略或分页存储 |
| K4 | 小程序单次最多拉取 500 条 | 超过 500 条后数据不完整 | 改为循环翻页至 `has_more = false`，或服务端筛选 |
| K5 | 个人主体无法使用同声传译插件 | 语音输入不可用 | 保持可选降级，或改用其他录音转写方案 |
| K6 | 排序号为全局字段，按视图重排分配 `1..N` | 不同分类重排可能产生相同排序号，跨分类顺序不完全稳定 | 改为全局唯一序号，或把排序范围限定在分类内并加分类前缀 |
| K7 | 小程序无离线队列 | 断网时保存/完成/删除直接失败 | 增加本地待同步队列，或明确提示需联网 |
| K8 | `使用说明.txt` 仍写「首次保存自动全量推送」 | 与现行「保存与推送分离」不一致 | 更新使用说明 |
| K9 | `README.md` / 使用说明提到「每日语录」「今日专注卡片」 | 新标签页当前未渲染语录/专注卡片 | 补实现或更新文案 |
| K10 | 无自动化测试与 lint | 回归依赖手工验证 | 增加最小冒烟脚本与字段契约测试 |

---

## 12. 更新记录

| 日期 | 内容 |
| --- | --- |
| 2026-08-09 | 技术方案 v3.0（HTML 设计稿）：飞书多维表格联动 + 小程序同步 |
| 2026-08-10 | Chrome 扩展 v3.0 基线实现：悬浮球、面板、新标签页、弹窗、同步模块 |
| 2026-08-15 | 微信小程序初版：首页、记一笔、设置，复用飞书字段 |
| 2026-08-22 | 小程序工程配置调整 |
| 2026-10-14 | 发布 `FloatMemo-Extension-v3.0.zip` |
| 2026-11-10 ~ 11 | 小程序样式与配置调整 |
| 2026-11-14 | 飞书设置页、新标签页、诊断页、使用说明更新 |
| 2026-11-18 | 跨端拖拽排序落地；修复 `排序号` 字段类型（`1254062`）；同步改为全量拉取 + `memo_id` 合并；配置保存与全量推送分离；Service Worker 重启后配置重载 |
| 2026-11-19 | 仓库目录重组；建立本文档，合并历史设计稿与以上全部实现更新 |

---

## 13. 附录：关键文件索引

| 文件 | 职责 |
| --- | --- |
| `extension/manifest.json` | 扩展清单、权限、注入入口、快捷键 |
| `extension/background.js` | Service Worker：存储、分类、提醒、右键菜单、消息分发、导出导入 |
| `extension/feishu-api.js` | 飞书 API 封装：Token、CRUD、搜索、批量、字段管理、字段映射、排序 |
| `extension/sync-engine.js` | 同步引擎：队列、推送、全量拉取、合并、状态、首次全量推送 |
| `extension/sync-status.js` | 悬浮面板/弹窗同步状态 UI |
| `extension/content.js` / `content.css` | 悬浮球、侧边面板、内联编辑、分类选择、拖拽排序 |
| `extension/newtab.html` / `newtab.js` | 新标签页：时钟、搜索、快捷记录、三栏、同栏/跨栏拖拽 |
| `extension/popup.html` / `popup.js` | 工具栏弹窗：统计、筛选、快速添加、编辑、排序 |
| `extension/feishu-settings.html` / `feishu-settings.js` | 飞书配置、测试连接、立即同步、首次全量推送 |
| `extension/debug.html` / `debug.js` | 同步诊断 |
| `extension/quotes.js` | 语录数据（当前新标签页未渲染） |
| `miniprogram/app.js` / `app.json` | 小程序入口、全局数据、tabBar |
| `miniprogram/utils/feishu.js` | 小程序飞书 API 封装、字段映射、全量拉取、排序号字段保障 |
| `miniprogram/utils/classify.js` | 小程序本地分类关键词 |
| `miniprogram/pages/index/*` | 备忘列表、分类筛选、长按拖拽、完成/删除/改分类 |
| `miniprogram/pages/add/*` | 记一笔、本地分类、可选语音、直接创建云端记录 |
| `miniprogram/pages/settings/*` | App ID / Secret 配置与连接测试 |
| `docs/tech-spec/floatmemo-tech-spec.html` | 2026-08-09 历史设计稿（不再更新） |
