// ============================================================
// SyncEngine — 增量同步引擎
// 职责：离线队列管理、双向增量同步、冲突解决、状态管理
// 依赖：FeishuAPI、chrome.storage
// ============================================================

const SyncEngine = {

  // --- 同步状态 ---
  // offline | pending | syncing | synced | error
  status: 'offline',
  lastSyncTime: 0,       // 上次成功同步的时间戳（ms）
  lastError: null,       // 最近一次错误信息
  pendingCount: 0,       // 待同步条数

  // --- 同步锁（防止并发同步） ---
  _syncing: false,

  // --- 定时器 ID ---
  _timerId: null,
  SYNC_INTERVAL_MS: 2 * 60 * 1000,  // 2 分钟

  // --- storage key ---
  STORAGE_KEYS: {
    QUEUE: 'sync_queue',
    LAST_SYNC: 'last_sync_time',
    STATUS: 'sync_status',
    ID_MAP: 'feishu_id_map'  // memoId → recordId 映射
  },

  // ============================================================
  // 初始化
  // ============================================================
  async init() {
    // 先加载飞书配置（修复 SW 重启后 isConfigured 误判的根因）
    await FeishuAPI.init();

    // 恢复状态
    const data = await chrome.storage.local.get([
      this.STORAGE_KEYS.LAST_SYNC,
      this.STORAGE_KEYS.STATUS,
      this.STORAGE_KEYS.QUEUE
    ]);

    this.lastSyncTime = data[this.STORAGE_KEYS.LAST_SYNC] || 0;
    this.pendingCount = (data[this.STORAGE_KEYS.QUEUE] || []).length;

    // 设置初始状态
    if (navigator.onLine) {
      this.status = this.pendingCount > 0 ? 'pending' : (this.lastSyncTime > 0 ? 'synced' : 'offline');
    } else {
      this.status = 'offline';
    }

    console.log('[SyncEngine] Initialized, status:', this.status,
      'pending:', this.pendingCount, 'lastSync:', this.lastSyncTime);

    // 启动定时同步
    this.startAutoSync();
  },

  // ============================================================
  // 添加操作到同步队列
  // op: 'create' | 'update' | 'delete'
  // ============================================================
  async enqueue(op, memoId, memoData = null) {
    const data = await chrome.storage.local.get(this.STORAGE_KEYS.QUEUE);
    const queue = data[this.STORAGE_KEYS.QUEUE] || [];

    // 如果是 update/delete，检查队列中是否已有同 memoId 的操作
    // 如果已有 create，合并为 update；如果已有 update，合并为一个
    const existingIdx = queue.findIndex(item => item.memoId === memoId);
    if (existingIdx >= 0) {
      const existing = queue[existingIdx];
      if (existing.op === 'create' && (op === 'update' || op === 'delete')) {
        // create + update/delete → 合并为 create（数据更新为最新）
        if (op === 'delete') {
          // create 后又删除，直接移除队列项（不需要同步）
          queue.splice(existingIdx, 1);
        } else {
          existing.fields = memoData;
          existing.timestamp = Date.now();
        }
      } else if (existing.op === 'update' && op === 'update') {
        existing.fields = memoData;
        existing.timestamp = Date.now();
      } else if (existing.op === 'update' && op === 'delete') {
        existing.op = 'delete';
        existing.timestamp = Date.now();
      } else {
        // 其他情况追加新操作
        queue.push({ op, memoId, fields: memoData, timestamp: Date.now() });
      }
    } else {
      queue.push({ op, memoId, fields: memoData, timestamp: Date.now() });
    }

    await chrome.storage.local.set({ [this.STORAGE_KEYS.QUEUE]: queue });
    this.pendingCount = queue.length;

    // 更新状态
    if (this.status === 'synced' || this.status === 'offline') {
      this._setStatus('pending');
    }

    console.log('[SyncEngine] Enqueued:', op, 'memoId:', memoId, 'queue size:', queue.length);

    // 自动触发同步（非阻塞，2 秒延迟避免连续操作频繁同步）
    this._scheduleAutoSync();
  },

  // 延迟自动同步（防抖）
  _autoSyncTimer: null,
  _scheduleAutoSync() {
    if (this._autoSyncTimer) clearTimeout(this._autoSyncTimer);
    this._autoSyncTimer = setTimeout(() => {
      this._autoSyncTimer = null;
      this.sync().catch(e => console.log('[SyncEngine] Auto sync after enqueue failed:', e));
    }, 2000);
  },

  // ============================================================
  // 执行同步（主流程：先推后拉）
  // ============================================================
  async sync() {
    // 同步锁：占用时等待上一轮完成（最多等 20s），而不是直接跳过
    if (this._syncing) {
      console.log('[SyncEngine] Sync in progress, waiting for it to finish...');
      let waited = 0;
      while (this._syncing && waited < 20000) {
        await new Promise(r => setTimeout(r, 500));
        waited += 500;
      }
      if (this._syncing) {
        console.log('[SyncEngine] Sync still in progress after 20s, skipping');
        return { skipped: true };
      }
    }

    // 先从存储重新加载配置（避免 SW 重启后内存丢失）
    await FeishuAPI.reloadConfig();

    // 检查飞书配置
    if (!(await FeishuAPI.isConfigured())) {
      console.log('[SyncEngine] Feishu not configured, skipping sync');
      this._setStatus('error', '飞书未配置');
      return { success: false, error: '飞书未配置' };
    }

    // 检查网络
    if (!navigator.onLine) {
      this._setStatus('offline');
      return { success: false, error: '网络离线' };
    }

    // 确保"排序号"字段存在且类型正确（跨端拖拽排序同步依赖）；异常时中止同步并明确提示
    try {
      const sf = await FeishuAPI.ensureSortField();
      if (sf && sf.error) {
        this._setStatus('error', sf.error);
        return { success: false, error: sf.error };
      }
    } catch (e) {}

    this._syncing = true;
    this._setStatus('syncing');
    console.log('[SyncEngine] === Sync started ===');

    try {

      // Step 1: 推送本地变更到飞书
      const pushResult = await this._pushLocalChanges();
      console.log('[SyncEngine] Push result:', pushResult);

      // Step 2: 拉取飞书全量到本地（按 id 合并）
      const pullResult = await this._pullRemoteChanges();
      console.log('[SyncEngine] Pull result:', pullResult);

      // Step 3: 更新同步时间
      this.lastSyncTime = Date.now();
      await chrome.storage.local.set({ [this.STORAGE_KEYS.LAST_SYNC]: this.lastSyncTime });

      // Step 4: 只清除成功的队列项，保留失败的
      const failedItems = pushResult.failedItems || [];
      await chrome.storage.local.set({ [this.STORAGE_KEYS.QUEUE]: failedItems });
      this.pendingCount = failedItems.length;

      if (pushResult.errors > 0) {
        this._setStatus('error', `${pushResult.errors} 条同步失败`);
        this.lastError = `${pushResult.errors} 条同步失败`;
      } else {
        this._setStatus('synced');
        this.lastError = null;
      }

      console.log('[SyncEngine] === Sync completed ===');
      return {
        success: true,
        pushed: pushResult,
        pulled: pullResult,
        syncTime: this.lastSyncTime
      };

    } catch (e) {
      console.error('[SyncEngine] Sync failed:', e);
      this.lastError = e.message;
      this._setStatus('error', e.message);
      return { success: false, error: e.message };
    } finally {
      this._syncing = false;
    }
  },

  // ============================================================
  // Step 1: 推送本地变更到飞书
  // ============================================================
  async _pushLocalChanges() {
    const data = await chrome.storage.local.get(this.STORAGE_KEYS.QUEUE);
    const queue = data[this.STORAGE_KEYS.QUEUE] || [];

    if (queue.length === 0) {
      return { pushed: 0, errors: 0, failedItems: [] };
    }

    let pushed = 0;
    let errors = 0;
    const failedItems = [];

    // 获取 ID 映射表
    const mapData = await chrome.storage.local.get(this.STORAGE_KEYS.ID_MAP);
    const idMap = mapData[this.STORAGE_KEYS.ID_MAP] || {};

    for (const item of queue) {
      try {
        if (item.op === 'create') {
          // 新增记录到飞书
          const fields = FeishuAPI.memoToFields(item.fields);
          console.log('[SyncEngine] Creating record for memoId:', item.memoId, 'fields:', JSON.stringify(fields));
          const record = await FeishuAPI.createRecord(fields);

          // 保存 record_id 映射
          idMap[item.memoId] = record.record_id;
          await chrome.storage.local.set({ [this.STORAGE_KEYS.ID_MAP]: idMap });

          pushed++;
        } else if (item.op === 'update') {
          // 查找对应的飞书 record_id
          let recordId = idMap[item.memoId];

          if (!recordId) {
            // 映射表中没有，搜索飞书
            const record = await FeishuAPI.findByMemoId(item.memoId);
            if (record) {
              recordId = record.record_id;
              idMap[item.memoId] = recordId;
              await chrome.storage.local.set({ [this.STORAGE_KEYS.ID_MAP]: idMap });
            }
          }

          if (recordId) {
            const fields = FeishuAPI.memoToFields(item.fields);
            await FeishuAPI.updateRecord(recordId, fields);
            pushed++;
          } else {
            // 飞书中不存在，改为创建
            const fields = FeishuAPI.memoToFields(item.fields);
            const record = await FeishuAPI.createRecord(fields);
            idMap[item.memoId] = record.record_id;
            await chrome.storage.local.set({ [this.STORAGE_KEYS.ID_MAP]: idMap });
            pushed++;
          }
        } else if (item.op === 'delete') {
          // 软删除
          let recordId = idMap[item.memoId];

          if (!recordId) {
            const record = await FeishuAPI.findByMemoId(item.memoId);
            if (record) {
              recordId = record.record_id;
            }
          }

          if (recordId) {
            await FeishuAPI.softDelete(recordId);
            delete idMap[item.memoId];
            await chrome.storage.local.set({ [this.STORAGE_KEYS.ID_MAP]: idMap });
          }
          pushed++;
        }
      } catch (e) {
        console.error('[SyncEngine] Push error for memoId:', item.memoId, e);
        errors++;
        failedItems.push(item);
        // 单条失败不中断整体同步
      }
    }

    return { pushed, errors, failedItems };
  },

  // ============================================================
  // Step 2: 拉取飞书增量到本地
  // ============================================================
  async _pullRemoteChanges() {
    // 全量拉取（含已删除记录，用于同步删除），按 memo_id 合并到本地。
    // 不再依赖增量时间窗口，避免其他端（小程序/手机）写入的记录因更新时间早于
    // lastSyncTime 而被永久漏拉。
    const remoteRecords = await FeishuAPI.fetchAll(100, true);

    if (remoteRecords.length === 0) {
      return { pulled: 0, conflicts: 0 };
    }

    // 读取本地备忘
    const data = await chrome.storage.local.get('memos');
    const localMemos = data.memos || [];

    // 本地 memo 索引（id → memo 对象）
    const existingMap = new Map(localMemos.map(m => [m.id, m]));

    // 新增记录单独收集，最后放到列表最前面（最新的在最上）
    const newMemos = [];
    const removedIds = new Set();

    let pulled = 0;
    let conflicts = 0;

    // 获取 ID 映射表
    const mapData = await chrome.storage.local.get(this.STORAGE_KEYS.ID_MAP);
    const idMap = mapData[this.STORAGE_KEYS.ID_MAP] || {};

    for (const record of remoteRecords) {
      const remoteMemo = FeishuAPI.recordToMemo(record);
      const localMemo = existingMap.get(remoteMemo.id);

      if (!localMemo) {
        // 本地不存在
        if (remoteMemo.deleted) {
          // 远端已删除 → 不新增，仅清理映射
          delete idMap[remoteMemo.id];
        } else {
          // 远端有该记录 → 新增到本地，稍后插到列表顶部
          idMap[remoteMemo.id] = record.record_id;
          newMemos.push(remoteMemo);
          pulled++;
        }
      } else if (remoteMemo.deleted) {
        // 远端已删除 → 本地也删除（仅此处会移除记录）
        removedIds.add(remoteMemo.id);
        delete idMap[remoteMemo.id];
        pulled++;
      } else if ((remoteMemo.version || 0) >= (localMemo.version || 0)) {
        // 远端版本 ≥ 本地版本 → 远端覆盖本地（Last Write Wins）
        idMap[remoteMemo.id] = record.record_id;
        Object.assign(localMemo, remoteMemo);
        pulled++;
      } else {
        // 本地版本 > 远端版本 → 冲突，保留本地（下次推送会覆盖远端）
        conflicts++;
        console.log('[SyncEngine] Conflict on memoId:', remoteMemo.id,
          'local version:', localMemo.version, 'remote version:', remoteMemo.version);
      }
    }

    // 合并：新记录 + 原有记录（仅剔除远端已删除的），按排序号排序（最新在第一条）
    const mergedMemos = FeishuAPI.sortMemos(
      newMemos.concat(localMemos.filter(m => !removedIds.has(m.id)))
    );

    // 保存更新后的本地数据
    await chrome.storage.local.set({
      memos: mergedMemos,
      [this.STORAGE_KEYS.ID_MAP]: idMap
    });

    return { pulled, conflicts };
  },

  // ============================================================
  // 首次全量同步（把本地所有备忘推送到飞书）
  // ============================================================
  async firstFullPush() {
    // 先从存储重新加载配置
    await FeishuAPI.reloadConfig();
    if (!(await FeishuAPI.isConfigured())) {
      return { success: false, error: '飞书未配置' };
    }

    this._syncing = true;
    this._setStatus('syncing');

    try {

      // 同时检查 local 和 sync 存储
      let localData = await chrome.storage.local.get('memos');
      let localMemos = localData.memos;
      if (!localMemos) {
        console.log('[SyncEngine] No memos in local, trying sync storage...');
        const syncData = await chrome.storage.sync.get('memos');
        localMemos = syncData.memos;
        if (localMemos) {
          // 复制到 local 以便后续使用
          await chrome.storage.local.set({ memos: localMemos });
          console.log('[SyncEngine] Copied memos from sync to local:', localMemos.length);
        }
      }
      localMemos = localMemos || [];

      console.log('[SyncEngine] Local memos count:', localMemos.length);
      if (localMemos.length > 0) {
        console.log('[SyncEngine] First memo sample:', JSON.stringify(localMemos[0]));
      }

      if (localMemos.length === 0) {
        this._setStatus('error', '本地没有备忘数据');
        return { success: false, error: '本地没有备忘数据，请先添加几条备忘再推送' };
      }

      // 先拉取飞书已有数据（避免重复创建）
      let existingRecords = [];
      try {
        existingRecords = await FeishuAPI.fetchAll();
      } catch (e) {
        console.log('[SyncEngine] Fetch existing failed, treating as empty:', e.message);
      }

      const existingIds = new Set(
        existingRecords.map(r => FeishuAPI.recordToMemo(r).id)
      );

      // 获取 ID 映射表
      const mapData = await chrome.storage.local.get(this.STORAGE_KEYS.ID_MAP);
      const idMap = mapData[this.STORAGE_KEYS.ID_MAP] || {};

      let pushed = 0;
      let failed = 0;
      let lastError = '';

      // 筛选出飞书中不存在的备忘
      const toCreate = localMemos.filter(m => !existingIds.has(m.id));
      console.log('[SyncEngine] To create:', toCreate.length, 'existing:', existingRecords.length);

      if (toCreate.length === 0) {
        this.lastSyncTime = Date.now();
        await chrome.storage.local.set({
          [this.STORAGE_KEYS.LAST_SYNC]: this.lastSyncTime,
          [this.STORAGE_KEYS.QUEUE]: []
        });
        this.pendingCount = 0;
        this._setStatus('synced');
        return { success: true, pushed: 0 };
      }

      // 批量创建（每批最多 500 条）
      for (let i = 0; i < toCreate.length; i += 500) {
        const batch = toCreate.slice(i, i + 500);
        const fieldsArray = batch.map(m => FeishuAPI.memoToFields(m));

        try {
          const records = await FeishuAPI.batchCreate(fieldsArray);

          // 保存映射
          records.forEach((record, idx) => {
            idMap[batch[idx].id] = record.record_id;
          });

          pushed += batch.length;
        } catch (e) {
          console.error('[SyncEngine] Batch create failed:', e);
          lastError = e.message;
          // 降级为逐条创建
          for (const memo of batch) {
            try {
              const fields = FeishuAPI.memoToFields(memo);
              const record = await FeishuAPI.createRecord(fields);
              idMap[memo.id] = record.record_id;
              pushed++;
            } catch (err) {
              console.error('[SyncEngine] Single create failed for memoId:', memo.id, err);
              failed++;
              lastError = err.message;
            }
          }
        }
      }

      // 更新映射表和同步时间
      this.lastSyncTime = Date.now();
      await chrome.storage.local.set({
        [this.STORAGE_KEYS.ID_MAP]: idMap,
        [this.STORAGE_KEYS.LAST_SYNC]: this.lastSyncTime,
        [this.STORAGE_KEYS.QUEUE]: []
      });
      this.pendingCount = 0;

      if (pushed > 0) {
        this._setStatus('synced');
        console.log('[SyncEngine] First full push completed, pushed:', pushed, 'failed:', failed);
        return { success: true, pushed, failed };
      } else {
        this._setStatus('error', lastError);
        return { success: false, error: '推送失败：' + lastError, pushed: 0 };
      }
    } catch (e) {
      console.error('[SyncEngine] First full push failed:', e);
      this._setStatus('error', e.message);
      return { success: false, error: e.message };
    } finally {
      this._syncing = false;
    }
  },

  // ============================================================
  // 启动定时自动同步
  // ============================================================
  startAutoSync() {
    if (this._timerId) return;

    // 使用 chrome.alarms（Service Worker 中 setInterval 不可靠）
    chrome.alarms.create('feishu_sync', { periodInMinutes: this.SYNC_INTERVAL_MS / 60000 });

    // 监听网络恢复
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      // Service Worker 中无法直接监听 online 事件
      // 通过 alarms 定期检查
    }

    console.log('[SyncEngine] Auto sync started, interval:', this.SYNC_INTERVAL_MS / 1000, 's');
  },

  // 停止自动同步
  stopAutoSync() {
    chrome.alarms.clear('feishu_sync');
    console.log('[SyncEngine] Auto sync stopped');
  },

  // ============================================================
  // 状态管理
  // ============================================================
  _setStatus(status, error = null) {
    this.status = status;
    this.lastError = error;

    const statusData = {
      status,
      lastSyncTime: this.lastSyncTime,
      lastError: error,
      pendingCount: this.pendingCount
    };

    chrome.storage.local.set({ [this.STORAGE_KEYS.STATUS]: statusData });

    // 通知所有标签页更新同步状态 UI
    this._broadcastStatus(statusData);
  },

  async _broadcastStatus(statusData) {
    try {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        try {
          await chrome.tabs.sendMessage(tab.id, {
            action: 'SYNC_STATUS_UPDATE',
            data: statusData
          });
        } catch (e) {
          // 部分标签页可能没有 content script，忽略
        }
      }
    } catch (e) {}
  },

  // ============================================================
  // 获取当前同步状态（供 UI 查询）
  // ============================================================
  async getStatus() {
    const data = await chrome.storage.local.get(this.STORAGE_KEYS.STATUS);
    const stored = data[this.STORAGE_KEYS.STATUS];

    return {
      status: this.status,
      lastSyncTime: this.lastSyncTime || (stored?.lastSyncTime) || 0,
      lastError: this.lastError || (stored?.lastError) || null,
      pendingCount: this.pendingCount,
      configured: await FeishuAPI.isConfigured(),
      syncing: this._syncing
    };
  },

  // ============================================================
  // 保存飞书配置
  // ============================================================
  async saveConfig(config) {
    await chrome.storage.local.set({ feishu_config: config });

    // 重新加载 FeishuAPI 配置
    await FeishuAPI.reloadConfig();

    console.log('[SyncEngine] Feishu config saved');
    return { success: true };
  },

  // ============================================================
  // 获取飞书配置
  // ============================================================
  async getConfig() {
    const data = await chrome.storage.local.get('feishu_config');
    const cfg = data.feishu_config || {};
    return {
      appId: cfg.appId || '',
      appSecret: cfg.appSecret || '',
      appToken: cfg.appToken || '',
      tableId: cfg.tableId || ''
    };
  }
};

// 导出
if (typeof self !== 'undefined') {
  self.SyncEngine = SyncEngine;
}
