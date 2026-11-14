// ============================================================
// feishu-settings.js — 飞书同步设置页逻辑
// 职责：加载/保存飞书配置、测试连接、触发同步
// ============================================================

(function() {
  'use strict';

  // 字段说明表数据（与飞书多维表格中已创建的字段一致）
  const FIELD_DEFINITIONS = [
    { name: 'memo_id',      type: '文本',     desc: '备忘唯一 ID（时间戳）' },
    { name: '内容',          type: '文本',     desc: '备忘内容' },
    { name: '分类',          type: '单选',     desc: '工作 / 生活 / 学习' },
    { name: '状态',          type: '单选',     desc: '待办 / 已完成' },
    { name: '来源URL',       type: '超链接',   desc: '关联链接（学习收藏）' },
    { name: '来源',          type: '单选',     desc: '扩展 / 小程序' },
    { name: '提醒时间',      type: '日期时间', desc: '提醒时间' },
    { name: '创建时间',      type: '日期时间', desc: '创建时间（时间戳）' },
    { name: '更新时间',      type: '日期时间', desc: '更新时间（用于增量同步）' },
    { name: '最后查看',      type: '日期时间', desc: '最后打开时间' },
    { name: '复习序号',      type: '数字',     desc: '斐波那契复习进度索引' },
    { name: '已归档',        type: '复选框',   desc: '是否已归档' },
    { name: '已删除',        type: '复选框',   desc: '是否已删除（软删除标记）' },
    { name: '版本号',        type: '数字',     desc: '版本号（冲突检测用）' }
  ];

  // 状态文案映射
  const STATUS_LABELS = {
    synced:   '已同步',
    syncing:  '同步中...',
    pending:  '有待同步的变更',
    offline:  '离线模式',
    error:    '同步出错',
    unconfigured: '未配置飞书连接'
  };

  // ============================================================
  // 初始化
  // ============================================================
  function init() {
    renderFieldTable();
    loadConfig();
    loadSyncStatus();
    bindEvents();
    // 定时刷新同步状态
    setInterval(loadSyncStatus, 10000);
  }

  // ============================================================
  // 渲染字段说明表
  // ============================================================
  function renderFieldTable() {
    const tbody = document.getElementById('field-table-body');
    if (!tbody) return;

    tbody.innerHTML = FIELD_DEFINITIONS.map(f => `
      <tr style="border-bottom: 1px solid rgba(0,0,0,0.04);">
        <td style="padding: 8px 6px; color: #00b4d8; font-family: monospace; font-size: 11px;">${f.name}</td>
        <td style="padding: 8px 6px; color: #64748b; font-size: 11px;">${f.type}</td>
        <td style="padding: 8px 6px; color: #475569; font-size: 11px;">${f.desc}</td>
      </tr>
    `).join('');
  }

  // ============================================================
  // 加载已保存的配置
  // ============================================================
  function loadConfig() {
    try {
      chrome.runtime.sendMessage({ action: 'GET_FEISHU_CONFIG' }, (response) => {
        if (chrome.runtime.lastError || !response) return;

        document.getElementById('input-app-id').value = response.appId || '';
        document.getElementById('input-app-secret').value = response.appSecret || '';
        document.getElementById('input-app-token').value = response.appToken || '';
        document.getElementById('input-table-id').value = response.tableId || '';
      });
    } catch (e) {
      console.log('[FeishuSettings] Load config failed:', e);
    }
  }

  // ============================================================
  // 加载同步状态
  // ============================================================
  function loadSyncStatus() {
    try {
      chrome.runtime.sendMessage({ action: 'GET_SYNC_STATUS' }, (response) => {
        if (chrome.runtime.lastError || !response) return;
        updateSyncStatusDisplay(response);
      });
    } catch (e) {}
  }

  // ============================================================
  // 更新同步状态显示
  // ============================================================
  function updateSyncStatusDisplay(statusData) {
    const dot = document.getElementById('sync-dot');
    const text = document.getElementById('sync-info-text');
    if (!dot || !text) return;

    let statusKey = statusData.status || 'offline';
    if (statusData.configured === false) {
      statusKey = 'unconfigured';
    }

    // 更新圆点颜色
    dot.className = 'sync-dot ' + statusKey;

    // 更新文案
    let label = STATUS_LABELS[statusKey] || '未知状态';
    let details = [];

    if (statusData.pendingCount > 0 && statusKey !== 'synced') {
      details.push(`${statusData.pendingCount} 条待同步`);
    }
    if (statusData.lastSyncTime > 0) {
      details.push('上次同步：' + formatTime(statusData.lastSyncTime));
    }
    if (statusData.lastError && statusKey === 'error') {
      details.push('错误：' + statusData.lastError);
    }

    text.innerHTML = `<strong>${label}</strong>` + (details.length > 0 ? '<br><span style="font-size:11px;color:#94a3b8;">' + details.join(' · ') + '</span>' : '');

    // 按钮状态
    const syncBtn = document.getElementById('btn-sync-now');
    const firstSyncBtn = document.getElementById('btn-first-sync');
    if (syncBtn) {
      syncBtn.disabled = statusKey === 'syncing' || statusKey === 'unconfigured';
    }
    if (firstSyncBtn) {
      firstSyncBtn.disabled = statusKey === 'syncing' || statusKey === 'unconfigured';
    }
  }

  // ============================================================
  // 绑定事件
  // ============================================================
  function bindEvents() {
    // 保存配置
    document.getElementById('btn-save-config').addEventListener('click', saveConfig);

    // 测试连接
    document.getElementById('btn-test-connection').addEventListener('click', testConnection);

    // 立即同步
    document.getElementById('btn-sync-now').addEventListener('click', syncNow);

    // 首次全量推送
    document.getElementById('btn-first-sync').addEventListener('click', firstFullSync);
  }

  // ============================================================
  // 保存配置
  // ============================================================
  function saveConfig() {
    const config = {
      appId: document.getElementById('input-app-id').value.trim(),
      appSecret: document.getElementById('input-app-secret').value.trim(),
      appToken: document.getElementById('input-app-token').value.trim(),
      tableId: document.getElementById('input-table-id').value.trim()
    };

    // 验证
    if (!config.appId || !config.appSecret || !config.appToken || !config.tableId) {
      showStatus('config-status', 'error', '请填写所有必填字段');
      return;
    }

    const btn = document.getElementById('btn-save-config');
    btn.disabled = true;
    btn.textContent = '保存中...';

    try {
      chrome.runtime.sendMessage({ action: 'SAVE_FEISHU_CONFIG', config: config }, (response) => {
        btn.disabled = false;
        btn.textContent = '保存配置';

        if (chrome.runtime.lastError) {
          showStatus('config-status', 'error', '保存失败：' + chrome.runtime.lastError.message);
          return;
        }

        if (response && response.success) {
          if (response.firstSync) {
            const pushed = response.result?.pushed || 0;
            showStatus('config-status', 'success', `配置已保存！首次全量推送完成，共推送 ${pushed} 条备忘到飞书。`);
          } else {
            showStatus('config-status', 'success', '配置已保存！同步已激活。');
          }
          loadSyncStatus();
        } else {
          showStatus('config-status', 'error', '保存失败：' + (response?.error || '未知错误'));
        }
      });
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '保存配置';
      showStatus('config-status', 'error', '保存出错：' + e.message);
    }
  }

  // ============================================================
  // 测试连接
  // ============================================================
  function testConnection() {
    // 先保存当前输入的配置（不触发首次同步）
    const config = {
      appId: document.getElementById('input-app-id').value.trim(),
      appSecret: document.getElementById('input-app-secret').value.trim(),
      appToken: document.getElementById('input-app-token').value.trim(),
      tableId: document.getElementById('input-table-id').value.trim()
    };

    if (!config.appId || !config.appSecret) {
      showStatus('config-status', 'error', '请先填写 App ID 和 App Secret');
      return;
    }

    const btn = document.getElementById('btn-test-connection');
    btn.disabled = true;
    btn.textContent = '测试中...';

    // 先临时保存配置（让 background 能读取到）
    try {
      chrome.runtime.sendMessage({ action: 'SAVE_FEISHU_CONFIG', config: config }, (saveRes) => {
        // 然后测试连接
        chrome.runtime.sendMessage({ action: 'TEST_FEISHU_CONNECTION' }, (response) => {
          btn.disabled = false;
          btn.textContent = '测试连接';

          if (chrome.runtime.lastError) {
            showStatus('config-status', 'error', '测试失败：' + chrome.runtime.lastError.message);
            return;
          }

          if (response && response.success) {
            showStatus('config-status', 'success', '连接成功！' + (response.message || ''));
          } else {
            showStatus('config-status', 'error', '连接失败：' + (response?.error || '未知错误'));
          }
        });
      });
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '测试连接';
      showStatus('config-status', 'error', '测试出错：' + e.message);
    }
  }

  // ============================================================
  // 立即同步
  // ============================================================
  function syncNow() {
    const btn = document.getElementById('btn-sync-now');
    btn.disabled = true;
    btn.textContent = '同步中...';

    try {
      chrome.runtime.sendMessage({ action: 'SYNC_NOW' }, (response) => {
        btn.disabled = false;
        btn.textContent = '立即同步';

        if (chrome.runtime.lastError) {
          showStatus('config-status', 'error', '同步失败：' + chrome.runtime.lastError.message);
          return;
        }

        if (response && response.success) {
          const pushed = response.pushed?.pushed || 0;
          const pulled = response.pulled?.pulled || 0;
          const conflicts = response.pulled?.conflicts || 0;
          let msg = `同步成功！推送 ${pushed} 条，拉取 ${pulled} 条`;
          if (conflicts > 0) msg += `，${conflicts} 条冲突已按 Last Write Wins 处理`;
          showStatus('config-status', 'success', msg);
        } else {
          showStatus('config-status', 'error', '同步失败：' + (response?.error || '未知错误'));
        }

        loadSyncStatus();
      });
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '立即同步';
      showStatus('config-status', 'error', '同步出错：' + e.message);
    }
  }

  // ============================================================
  // 首次全量推送
  // ============================================================
  function firstFullSync() {
    if (!confirm('确认将本地所有备忘录推送到飞书多维表格？\n\n注意：如果飞书中已有数据，重复的记录会被跳过。')) {
      return;
    }

    const btn = document.getElementById('btn-first-sync');
    btn.disabled = true;
    btn.textContent = '推送中...';

    try {
      chrome.runtime.sendMessage({ action: 'FIRST_FULL_SYNC' }, (response) => {
        btn.disabled = false;
        btn.textContent = '首次全量推送';

        if (chrome.runtime.lastError) {
          showStatus('config-status', 'error', '推送失败：' + chrome.runtime.lastError.message);
          return;
        }

        if (response && response.success) {
          const pushed = response.pushed || 0;
          const failed = response.failed || 0;
          if (pushed > 0) {
            let msg = `全量推送完成！共推送 ${pushed} 条备忘到飞书。`;
            if (failed > 0) msg += `（${failed} 条失败）`;
            showStatus('config-status', 'success', msg);
          } else {
            showStatus('config-status', 'error', '推送了 0 条，本地可能没有备忘数据');
          }
        } else {
          showStatus('config-status', 'error', '推送失败：' + (response?.error || '未知错误'));
        }

        loadSyncStatus();
      });
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '首次全量推送';
      showStatus('config-status', 'error', '推送出错：' + e.message);
    }
  }

  // ============================================================
  // 工具函数
  // ============================================================
  function showStatus(elementId, type, message) {
    const el = document.getElementById(elementId);
    if (!el) return;
    el.className = 'status-box ' + type;
    el.textContent = message;
    el.style.display = 'block';

    // 5 秒后自动隐藏（成功状态）
    if (type === 'success') {
      setTimeout(() => {
        el.style.display = 'none';
      }, 5000);
    }
  }

  function formatTime(timestamp) {
    if (!timestamp) return '从未';
    const diff = Date.now() - timestamp;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    const d = new Date(timestamp);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  // 启动
  init();
})();
