// FloatMemo Background Service Worker v3.0
// 负责：右键菜单、定时提醒、数据存储、跨页面通信、性格引擎提醒策略、飞书同步

// 引入飞书同步模块
importScripts('feishu-api.js', 'sync-engine.js');

const DEFAULT_MEMOS = [
  { id: 1, text: 'Q3产品路线图评审', category: 'work', remind: null, created: Date.now() },
  { id: 2, text: '买牛奶和面包', category: 'life', remind: null, created: Date.now() },
  { id: 3, text: 'TypeScript 高级教程', category: 'learn', url: 'https://www.typescriptlang.org/docs/', remind: null, created: Date.now() },
  { id: 4, text: '周五下午团队周会', category: 'work', remind: null, created: Date.now() },
  { id: 5, text: 'Rust 异步编程实战', category: 'learn', url: 'https://rust-lang.github.io/async-book/', remind: null, created: Date.now() },
];

const DEFAULT_SETTINGS = {
  floatBallPosition: 'bottom-right',
  floatBallVisible: true,
  theme: 'neon',
  autoClassify: true,
  // === 性格引擎 ===
  personality: 'balanced',  // quiet | balanced | aggressive
  // === 场景感知时段 ===
  timeSlots: {
    work: { start: 9, end: 18, weekend: false },
    life: { start: 7, end: 9, weekend: true, eveningStart: 18, eveningEnd: 21 },
    learn: { start: 20, end: 23, weekend: true }
  },
  // === 免打扰 ===
  doNotDisturb: { enabled: false, start: '23:00', end: '08:00' },
  // === 斐波那契复习（学习链接专用）===
  fibonacciReview: true,
  // === 过期归档 ===
  autoArchive: 30  // 超过30天不打开的学习链接自动归档
};

// 斐波那契数列（复习间隔天数）
const FIB_SEQUENCE = [1, 2, 3, 5, 8, 13, 21];

// ============================================================
// 跨设备同步辅助函数
// ============================================================

/**
 * 优先从 sync 读取，如果不存在则回退到 local
 */
async function readStorage(keys) {
  const syncData = await chrome.storage.sync.get(keys);
  const localData = await chrome.storage.local.get(keys);
  const result = {};
  const keyArr = Array.isArray(keys) ? keys : [keys];
  for (const key of keyArr) {
    result[key] = syncData[key] !== undefined ? syncData[key] : localData[key];
  }
  return result;
}

/**
 * 同时写入 local 和 sync（sync 失败时仅保留 local）
 */
async function writeStorage(data) {
  await chrome.storage.local.set(data);
  try {
    await chrome.storage.sync.set(data);
  } catch (e) {
    console.log('[FloatMemo] sync storage write failed (quota exceeded?), fallback to local only:', e);
  }
}

/**
 * 初始化时从 sync 同步数据到 local
 */
async function syncStorage() {
  const syncData = await chrome.storage.sync.get(['memos', 'settings']);
  const localData = await chrome.storage.local.get(['memos', 'settings']);
  const updates = {};
  if (syncData.memos && !localData.memos) {
    updates.memos = syncData.memos;
  }
  if (syncData.settings && !localData.settings) {
    updates.settings = syncData.settings;
  }
  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
    console.log('[FloatMemo] Synced data from sync to local:', Object.keys(updates));
  }
}

// ============================================================
// 保存备忘（带本地AI分类 + 性格引擎自动提醒）
// ============================================================
async function saveMemo(text, url, forcedCategory) {
  console.log('[FloatMemo] saveMemo called:', text, url);
  const data = await readStorage('memos');
  const memos = data.memos || [];

  // 指定了分类则直接使用（如新标签页分栏添加），否则走本地自动分类
  const category = ['work', 'life', 'learn'].includes(forcedCategory) ? forcedCategory : classifyLocal(text, url);

  const newMemo = {
    id: Date.now(),
    text: text.substring(0, 100),
    category,
    url: url || null,
    remind: null,
    created: Date.now(),
    lastOpened: null,
    fibIndex: 0,  // 斐波那契复习进度
    archived: false,
    // 新备忘排序号取负时间戳：永远排在所有记录最前（最新在第一条）
    sortOrder: -Math.floor(Date.now() / 1000)
  };

  memos.unshift(newMemo);
  await writeStorage({ memos: memos.slice(0, 200) });

  console.log('[FloatMemo] Memo saved, total:', memos.length);

  // 加入飞书同步队列（直接从存储检查配置，避免内存未加载导致 isConfigured 误判）
  try {
    const cfgData = await chrome.storage.local.get('feishu_config');
    const cfg = cfgData.feishu_config;
    if (cfg && cfg.appId && cfg.appSecret) {
      await FeishuAPI.reloadConfig();
      await SyncEngine.enqueue('create', newMemo.id, newMemo);
      console.log('[FloatMemo] Memo enqueued for sync');
    } else {
      console.log('[FloatMemo] Feishu not configured, skipping sync');
    }
  } catch (e) {
    console.log('[FloatMemo] Sync enqueue failed:', e);
  }

  // 根据性格引擎自动安排第一次提醒
  await scheduleSmartReminder(newMemo);

  // 通知所有打开的 content script 刷新
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      try { await chrome.tabs.sendMessage(tab.id, { action: 'REFRESH_MEMOS' }); }
      catch (e) {}
    }
  } catch (e) {}

  return true;
}

// ============================================================
// 智能提醒调度器（性格引擎核心）
// ============================================================
async function scheduleSmartReminder(memo) {
  const s = await readStorage('settings');
  const settings = s.settings || DEFAULT_SETTINGS;
  const now = new Date();

  // 检查免打扰
  if (isDoNotDisturb(now, settings.doNotDisturb)) return;

  let delayMinutes = 0;

  // === 学习链接 → 斐波那契复习 ===
  if (memo.category === 'learn' && settings.fibonacciReview) {
    const fibDays = FIB_SEQUENCE[Math.min(memo.fibIndex || 0, FIB_SEQUENCE.length - 1)];
    const target = new Date(memo.created);
    target.setDate(target.getDate() + fibDays);
    target.setHours(20, 0, 0, 0); // 默认晚上8点提醒学习

    // 调整到学习时段内
    const slot = settings.timeSlots.learn;
    if (slot) {
      target.setHours(slot.start, 0, 0, 0);
    }

    if (target <= now) target.setDate(target.getDate() + 1);
    delayMinutes = Math.max(1, Math.ceil((target - now) / 60000));
  }
  // === 工作备忘 → 逼近式提醒 ===
  else if (memo.category === 'work') {
    const slot = settings.timeSlots.work;
    const target = nextSlotTime(now, slot);
    delayMinutes = Math.max(1, Math.ceil((target - now) / 60000));
  }
  // === 生活备忘 → 早晚时段 ===
  else if (memo.category === 'life') {
    const slot = settings.timeSlots.life;
    const target = nextSlotTime(now, slot);
    delayMinutes = Math.max(1, Math.ceil((target - now) / 60000));
  }

  // 性格调整
  if (settings.personality === 'quiet') {
    delayMinutes *= 2; // 安静模式：延迟翻倍
  } else if (settings.personality === 'aggressive') {
    delayMinutes = Math.max(1, Math.floor(delayMinutes * 0.5)); // 积极模式：提前一半
  }

  if (delayMinutes > 0) {
    await chrome.alarms.create('smart_' + memo.id, { delayInMinutes: delayMinutes });
    console.log('[FloatMemo] Smart reminder scheduled for memo', memo.id, 'in', delayMinutes, 'minutes');
  }
}

// 计算下一个时段时间点
function nextSlotTime(now, slot) {
  if (!slot) return new Date(now.getTime() + 60 * 60000);

  const isWeekend = now.getDay() === 0 || now.getDay() === 6;
  let targetHour = slot.start;

  // 生活备忘有两个时段：早晚
  if (slot.eveningStart !== undefined) {
    if (now.getHours() < slot.end) {
      targetHour = slot.start;
    } else if (now.getHours() < slot.eveningEnd) {
      targetHour = slot.eveningStart;
    } else {
      targetHour = slot.start;
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, targetHour, 0);
    }
  }

  let target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), targetHour, 0);
  if (target <= now) {
    target.setDate(target.getDate() + 1);
  }

  // 周末检查
  if (!slot.weekend && (target.getDay() === 0 || target.getDay() === 6)) {
    while (target.getDay() === 0 || target.getDay() === 6) {
      target.setDate(target.getDate() + 1);
    }
  }

  return target;
}

// 检查是否免打扰
function isDoNotDisturb(now, dnd) {
  if (!dnd || !dnd.enabled) return false;
  const [sh, sm] = dnd.start.split(':').map(Number);
  const [eh, em] = dnd.end.split(':').map(Number);
  const startM = sh * 60 + sm;
  const endM = eh * 60 + em;
  const nowM = now.getHours() * 60 + now.getMinutes();

  if (startM < endM) {
    return nowM >= startM && nowM < endM;
  } else {
    // 跨夜时段（如 23:00-08:00）
    return nowM >= startM || nowM < endM;
  }
}

// ============================================================
// 本地AI分类（无需API）
// ============================================================
function classifyLocal(text, url) {
  if (url && !/会议|评审|报告|项目/.test(text)) return 'learn';

  const rules = {
    work: ['会议', '评审', '报告', '项目', '周会', '需求', '客户', '上线', '部署', 'deadline', '汇报', 'KPI', 'OKR', '邮件', '文档'],
    life: ['买', '缴费', '水电', '快递', '超市', '做饭', '运动', '牙科', '医院', '取', '预约', '打扫', '聚餐', '生日', '电影'],
    learn: ['教程', '学习', '笔记', '收藏', '阅读', '课程', '书', '入门', '实战', '指南', '链接', '视频', '文章', '知识', '技能']
  };

  let scores = { work: 0, life: 0, learn: 0 };
  const lowerText = text.toLowerCase();

  for (const [cat, words] of Object.entries(rules)) {
    for (const word of words) {
      if (lowerText.includes(word)) scores[cat] += 1;
    }
  }

  const result = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return result[1] > 0 ? result[0] : 'work';
}

// ============================================================
// 初始化
// ============================================================
chrome.runtime.onInstalled.addListener(() => {
  console.log('[FloatMemo] Extension installed');

  // 初始化：先尝试从 sync 同步到 local
  syncStorage().then(() => {
    chrome.storage.local.get(['memos', 'settings'], (result) => {
      if (!result.memos || result.memos.length === 0) {
        chrome.storage.local.set({ memos: DEFAULT_MEMOS });
        console.log('[FloatMemo] Default memos initialized:', DEFAULT_MEMOS.length, 'items');
      }
      if (!result.settings) {
        chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
      }
    });
  });

  // 创建右键菜单
  chrome.contextMenus.create({
    id: 'save-to-floatmemo',
    title: '收藏到 FloatMemo',
    contexts: ['selection', 'page', 'link']
  }, () => {
    console.log('[FloatMemo] Context menu created, error:', chrome.runtime.lastError?.message);
  });

  // 启动每日扫描定时器
  chrome.alarms.create('daily_scan', { periodInMinutes: 360 }); // 每6小时扫描一次

  // 初始化飞书同步引擎
  SyncEngine.init().then(() => {
    console.log('[FloatMemo] SyncEngine initialized');
    // 启动时自动同步一次（sync 内部会检查配置）
    SyncEngine.sync().catch(e => console.log('[FloatMemo] Auto sync on startup failed:', e));
  }).catch(e => {
    console.log('[FloatMemo] SyncEngine init failed:', e);
  });
});

// ============================================================
// 右键菜单
// ============================================================
// ============================================================
// 全局快捷键：F9 唤醒/隐藏悬浮面板
// ============================================================
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'toggle_floatmemo') {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.id) {
        await chrome.tabs.sendMessage(tab.id, { action: 'TOGGLE_PANEL' });
      }
    } catch (e) {
      console.log('[FloatMemo] F9 toggle failed:', e);
    }
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'save-to-floatmemo') {
    let content = '';
    let url = tab?.url || null;

    if (info.selectionText) {
      content = info.selectionText;
    } else if (info.linkText) {
      content = info.linkText;
      url = info.linkUrl || url;
    } else {
      content = tab?.title || '未命名收藏';
    }

    try {
      await saveMemo(content, url);
      // Edge 不支持 buttons 参数，使用 try-catch 保护
      try {
        chrome.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon128.png',
          title: 'FloatMemo',
          message: '已收藏：' + content.substring(0, 30) + (content.length > 30 ? '...' : '')
        });
      } catch (e) { console.log('[FloatMemo] Notification skipped:', e); }
    } catch (e) {
      console.log('[FloatMemo] Context menu save failed:', e);
    }
  }
});

// ============================================================
// 定时提醒系统（支持性格引擎 + 手动提醒）
// ============================================================
chrome.alarms.onAlarm.addListener(async (alarm) => {
  // === 飞书定时同步 ===
  if (alarm.name === 'feishu_sync') {
    console.log('[FloatMemo] Auto sync triggered by alarm');
    SyncEngine.sync().catch(e => console.log('[FloatMemo] Auto sync failed:', e));
    return;
  }

  // === 每日扫描：检查学习链接斐波那契复习 ===
  if (alarm.name === 'daily_scan') {
    await runDailyScan();
    return;
  }

  // === 智能提醒 / 手动提醒 ===
  if (alarm.name.startsWith('smart_') || alarm.name.startsWith('remind_')) {
    const memoId = parseInt(alarm.name.replace('smart_', '').replace('remind_', ''));
    const data = await readStorage('memos');
    const memo = (data.memos || []).find(m => m.id === memoId);

    if (!memo || memo.archived) return;

    const s = await readStorage('settings');
    const settings = s.settings || DEFAULT_SETTINGS;

    // 免打扰检查
    if (isDoNotDisturb(new Date(), settings.doNotDisturb)) {
      // 延后到免打扰结束
      const dnd = settings.doNotDisturb;
      const [eh, em] = dnd.end.split(':').map(Number);
      const target = new Date();
      target.setHours(eh, em + 5, 0, 0); // 免打扰结束后5分钟
      if (target <= new Date()) target.setDate(target.getDate() + 1);
      const delay = Math.ceil((target - new Date()) / 60000);
      await chrome.alarms.create(alarm.name, { delayInMinutes: delay });
      return;
    }

    // 发送通知（Edge 可能不支持 buttons，做兼容处理）
    const catLabel = { work: '工作', life: '生活', learn: '学习' }[memo.category] || '备忘';
    const prefix = memo.category === 'learn' ? '📚 学习复习' : '⏰ ' + catLabel + '提醒';
    const notifOptions = {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'FloatMemo · ' + prefix,
      message: memo.text,
      requireInteraction: memo.category === 'work'
    };
    // buttons 参数在部分浏览器中不支持，单独添加
    if (memo.url && chrome.notifications.Buttons) {
      notifOptions.buttons = [{ title: '打开链接' }];
    }
    try {
      chrome.notifications.create(alarm.name, notifOptions);
    } catch (e) {
      console.log('[FloatMemo] Notification failed:', e);
    }

    // 如果是斐波那契复习，推进索引并安排下一次
    if (alarm.name.startsWith('smart_') && memo.category === 'learn' && settings.fibonacciReview) {
      memo.fibIndex = (memo.fibIndex || 0) + 1;
      const memos = data.memos || [];
      const idx = memos.findIndex(m => m.id === memoId);
      if (idx >= 0) memos[idx] = memo;
      await writeStorage({ memos });

      // 安排下一次复习
      const nextFib = FIB_SEQUENCE[Math.min(memo.fibIndex, FIB_SEQUENCE.length - 1)];
      const nextTarget = new Date();
      nextTarget.setDate(nextTarget.getDate() + nextFib);
      nextTarget.setHours(settings.timeSlots.learn?.start || 20, 0, 0, 0);
      const delay = Math.max(1, Math.ceil((nextTarget - new Date()) / 60000));
      await chrome.alarms.create('smart_' + memoId, { delayInMinutes: delay });
      console.log('[FloatMemo] Next fib review scheduled in', nextFib, 'days');
    }
  }
});

// 通知按钮点击（打开链接）
chrome.notifications.onButtonClicked.addListener(async (notifId, btnIdx) => {
  const memoId = parseInt(notifId.replace('smart_', '').replace('remind_', ''));
  const data = await readStorage('memos');
  const memo = (data.memos || []).find(m => m.id === memoId);
  if (memo && memo.url) {
    chrome.tabs.create({ url: memo.url });
    // 标记为已打开，重置斐波那契索引
    memo.lastOpened = Date.now();
    memo.fibIndex = 0;
    const memos = data.memos || [];
    const idx = memos.findIndex(m => m.id === memoId);
    if (idx >= 0) memos[idx] = memo;
    await writeStorage({ memos });
  }
});

// ============================================================
// 每日扫描：归档过期学习链接
// ============================================================
async function runDailyScan() {
  console.log('[FloatMemo] Running daily scan...');
  const data = await readStorage(['memos', 'settings']);
  const memos = data.memos || [];
  const settings = data.settings || DEFAULT_SETTINGS;

  let changed = false;
  const archiveDays = settings.autoArchive || 30;

  for (const memo of memos) {
    if (memo.category === 'learn' && !memo.archived && memo.lastOpened) {
      const daysSinceOpen = Math.floor((Date.now() - memo.lastOpened) / 86400000);
      if (daysSinceOpen > archiveDays) {
        memo.archived = true;
        changed = true;
      }
    }
  }

  if (changed) {
    await writeStorage({ memos });
    console.log('[FloatMemo] Archived some old learning links');
  }
}

// ============================================================
// 消息处理
// ============================================================
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  handleMessage(request).then(sendResponse).catch(err => {
    console.log('[FloatMemo BG] Message error:', err);
    sendResponse({ error: err.message });
  });
  return true;
});

async function handleMessage(request) {
  switch (request.action) {
    case 'GET_MEMOS': {
      const data = await readStorage('memos');
      // 按排序号排序返回（最新在第一条 / 拖拽自定义顺序）
      return { memos: FeishuAPI.sortMemos(data.memos || []) };
    }

    case 'SAVE_MEMO': {
      await saveMemo(request.text, request.url, request.category);
      return { success: true, memos: (await readStorage('memos')).memos || [] };
    }

    case 'DELETE_MEMO': {
      const d = await readStorage('memos');
      const filtered = (d.memos || []).filter(m => m.id !== request.id);
      await writeStorage({ memos: filtered });
      // 加入飞书同步队列（直接检查存储）
      try {
        const cfgData = await chrome.storage.local.get('feishu_config');
        if (cfgData.feishu_config && cfgData.feishu_config.appId) {
          await SyncEngine.enqueue('delete', request.id);
        }
      } catch (e) {}
      return { success: true };
    }

    case 'SET_REMIND': {
      // 手动设置提醒（保留原有功能）
      const rd = await readStorage('memos');
      const rmemos = rd.memos || [];
      const target = rmemos.find(m => m.id === request.id);
      if (target) {
        target.remind = request.time;
        await writeStorage({ memos: rmemos });
        const delay = parseRemindTime(request.time);
        if (delay > 0) {
          chrome.alarms.create('remind_' + request.id, { delayInMinutes: delay });
        }
      }
      return { success: true };
    }

    case 'TOGGLE_COMPLETE': {
      const td = await readStorage('memos');
      const tmemos = td.memos || [];
      const target = tmemos.find(m => m.id === request.id);
      if (target) {
        target.completed = !target.completed;
        target.completedAt = target.completed ? Date.now() : null;
        // 完成后清除相关提醒
        if (target.completed) {
          await chrome.alarms.clear('smart_' + request.id);
          await chrome.alarms.clear('remind_' + request.id);
        } else {
          // 取消完成后重新安排智能提醒
          await scheduleSmartReminder(target);
        }
        await writeStorage({ memos: tmemos });
        // 加入飞书同步队列（直接检查存储）
        try {
          const cfgData = await chrome.storage.local.get('feishu_config');
          if (cfgData.feishu_config && cfgData.feishu_config.appId) {
            await SyncEngine.enqueue('update', request.id, target);
          }
        } catch (e) {}
        // 广播刷新
        try {
          const tabs = await chrome.tabs.query({});
          for (const tab of tabs) {
            try { await chrome.tabs.sendMessage(tab.id, { action: 'REFRESH_MEMOS' }); }
            catch (e) {}
          }
        } catch (e) {}
      }
      return { success: true, completed: target?.completed };
    }

    case 'GET_SETTINGS': {
      const s = await readStorage('settings');
      return { settings: s.settings || DEFAULT_SETTINGS };
    }

    case 'SAVE_SETTINGS': {
      const current = await readStorage('settings');
      const merged = { ...(current.settings || DEFAULT_SETTINGS), ...request.settings };
      await writeStorage({ settings: merged });
      console.log('[FloatMemo] Settings saved:', merged.personality);
      // 重新调度所有未归档备忘的提醒
      await rescheduleAllSmartReminders();
      return { success: true, settings: merged };
    }

    case 'MARK_OPENED': {
      const md = await readStorage('memos');
      const mmemos = md.memos || [];
      const idx = mmemos.findIndex(m => m.id === request.id);
      if (idx >= 0) {
        mmemos[idx].lastOpened = Date.now();
        mmemos[idx].fibIndex = 0;
        await writeStorage({ memos: mmemos });
      }
      return { success: true };
    }

    // 更新单条备忘的文本或分类
    case 'UPDATE_MEMO': {
      const ud = await readStorage('memos');
      const umemos = ud.memos || [];
      const uIdx = umemos.findIndex(m => m.id === request.id);
      if (uIdx < 0) {
        return { success: false, error: '备忘录不存在' };
      }
      if (request.text !== undefined) {
        umemos[uIdx].text = request.text.substring(0, 100);
      }
      if (request.category !== undefined) {
        umemos[uIdx].category = request.category;
      }
      await writeStorage({ memos: umemos });
      // 加入飞书同步队列（直接检查存储）
      try {
        const cfgData = await chrome.storage.local.get('feishu_config');
        if (cfgData.feishu_config && cfgData.feishu_config.appId) {
          await SyncEngine.enqueue('update', request.id, umemos[uIdx]);
        }
      } catch (e) {}
      // 广播刷新到所有标签页
      try {
        const tabs = await chrome.tabs.query({});
        for (const tab of tabs) {
          try { await chrome.tabs.sendMessage(tab.id, { action: 'REFRESH_MEMOS' }); }
          catch (e) {}
        }
      } catch (e) {}
      return { success: true };
    }

    // 按照 orderedIds 顺序重新排列备忘录，并重新分配排序号（1..N）
    case 'REORDER_MEMOS': {
      const od = await readStorage('memos');
      const oMemos = od.memos || [];
      const idSet = new Set(request.orderedIds);
      // 按 orderedIds 顺序提取存在的备忘，再追加不在列表中的
      const reordered = [];
      for (const id of request.orderedIds) {
        const memo = oMemos.find(m => m.id === id);
        if (memo) reordered.push(memo);
      }
      for (const memo of oMemos) {
        if (!idSet.has(memo.id)) reordered.push(memo);
      }
      // 视图内（orderedIds 中的）记录按新顺序分配排序号 1..N，其余保持原值
      const viewIdSet = new Set(request.orderedIds);
      for (let i = 0; i < reordered.length; i++) {
        if (viewIdSet.has(reordered[i].id)) {
          reordered[i].sortOrder = i + 1;
        }
      }
      await writeStorage({ memos: reordered });
      // 同步飞书排序号（视图内记录入队更新）
      try {
        const cfgData = await chrome.storage.local.get('feishu_config');
        if (cfgData.feishu_config && cfgData.feishu_config.appId) {
          await FeishuAPI.reloadConfig();
          await FeishuAPI.ensureSortField();
          for (const id of request.orderedIds) {
            const memo = reordered.find(m => m.id === id);
            if (memo) await SyncEngine.enqueue('update', id, memo);
          }
        }
      } catch (e) {}
      return { success: true };
    }

    // 导出数据：读取所有数据并返回
    case 'EXPORT_DATA': {
      const data = await readStorage(['memos', 'settings']);
      const exportPayload = {
        version: 1,
        exportTime: Date.now(),
        memos: data.memos || [],
        settings: data.settings || DEFAULT_SETTINGS
      };
      const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      await chrome.downloads.download({
        url: url,
        filename: `floatmemo-backup-${dateStr}.json`,
        saveAs: true
      });
      URL.revokeObjectURL(url);
      return { success: true };
    }

    // 导入数据：验证并替换现有数据
    case 'IMPORT_DATA': {
      try {
        const payload = request.data;
        if (!payload || typeof payload !== 'object') {
          return { success: false, error: '无效的备份文件格式' };
        }
        // 简单验证结构
        if (!Array.isArray(payload.memos)) {
          return { success: false, error: '备份文件缺少 memos 数据' };
        }
        const memos = payload.memos.slice(0, 200);
        const settings = payload.settings || DEFAULT_SETTINGS;
        await writeStorage({ memos, settings });
        // 重新调度提醒
        await rescheduleAllSmartReminders();
        return { success: true, count: memos.length };
      } catch (e) {
        console.log('[FloatMemo] Import failed:', e);
        return { success: false, error: '导入失败：' + e.message };
      }
    }

    // ============================================================
    // 飞书同步相关 Action
    // ============================================================

    case 'SYNC_NOW': {
      const result = await SyncEngine.sync();
      return result;
    }

    case 'GET_SYNC_STATUS': {
      return await SyncEngine.getStatus();
    }

    case 'SAVE_FEISHU_CONFIG': {
      await SyncEngine.saveConfig(request.config);
      // 仅保存配置，不自动触发全量推送（避免 Token 失败时保存卡住）
      // 用户可在确认连接正常后，手动点击"首次全量推送"
      return { success: true, firstSync: false };
    }

    case 'GET_FEISHU_CONFIG': {
      return await SyncEngine.getConfig();
    }

    case 'TEST_FEISHU_CONNECTION': {
      await FeishuAPI.reloadConfig();
      return await FeishuAPI.testConnection();
    }

    case 'DEBUG_IS_CONFIGURED': {
      const beforeInit = {
        _initialized: FeishuAPI._initialized,
        appId: !!FeishuAPI.config.appId,
        appSecret: !!FeishuAPI.config.appSecret,
        appToken: FeishuAPI.config.appToken,
        tableId: FeishuAPI.config.tableId
      };
      const configured = await FeishuAPI.isConfigured();
      const afterInit = {
        _initialized: FeishuAPI._initialized,
        appId: !!FeishuAPI.config.appId,
        appSecret: !!FeishuAPI.config.appSecret,
        appToken: FeishuAPI.config.appToken,
        tableId: FeishuAPI.config.tableId
      };
      const rawData = await chrome.storage.local.get('feishu_config');
      return {
        configured,
        beforeInit,
        afterInit,
        rawStorage: rawData.feishu_config ? {
          appId: rawData.feishu_config.appId?.substring(0, 10) + '...',
          appSecret: !!rawData.feishu_config.appSecret,
          appToken: rawData.feishu_config.appToken,
          tableId: rawData.feishu_config.tableId
        } : null
      };
    }

    case 'FIRST_FULL_SYNC': {
      const result = await SyncEngine.firstFullPush();
      return result;
    }

    case 'OPEN_FEISHU_SETTINGS': {
      await chrome.tabs.create({ url: 'feishu-settings.html' });
      return { success: true };
    }

    default:
      return { error: 'Unknown action: ' + request.action };
  }
}

// 重新调度所有智能提醒（设置变更后调用）
async function rescheduleAllSmartReminders() {
  console.log('[FloatMemo] Rescheduling all smart reminders...');
  // 清除旧的 smart_ 提醒
  const alarms = await chrome.alarms.getAll();
  for (const a of alarms) {
    if (a.name.startsWith('smart_')) {
      await chrome.alarms.clear(a.name);
    }
  }
  // 重新调度
  const data = await readStorage('memos');
  const memos = (data.memos || []).filter(m => !m.archived);
  for (const memo of memos) {
    await scheduleSmartReminder(memo);
  }
  console.log('[FloatMemo] Rescheduled', memos.length, 'reminders');
}

// 解析提醒时间为分钟
function parseRemindTime(timeStr) {
  const map = {
    '15分钟后': 15,
    '1小时后': 60,
    '今天 18:00': () => {
      const now = new Date();
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0);
      if (target <= now) target.setDate(target.getDate() + 1);
      return Math.ceil((target - now) / 60000);
    },
    '明天 9:00': () => {
      const now = new Date();
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0);
      return Math.ceil((target - now) / 60000);
    }
  };
  const val = map[timeStr];
  return typeof val === 'function' ? val() : (val || 0);
}

// ============================================================
// Service Worker 启动时初始化同步引擎（处理 SW 被挂起后恢复）
// ============================================================
SyncEngine.init().then(() => {
  console.log('[FloatMemo] SyncEngine ready (SW wakeup)');
}).catch(e => {
  console.log('[FloatMemo] SyncEngine init on wakeup failed:', e);
});
