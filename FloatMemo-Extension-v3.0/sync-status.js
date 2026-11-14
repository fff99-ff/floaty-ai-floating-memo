// ============================================================
// SyncStatus — 同步状态 UI 组件
// 职责：在 Popup 和悬浮面板中展示同步状态、手动触发同步
// 依赖：chrome.runtime（通过消息与 background 通信）
// ============================================================

const SyncStatusUI = {

  // --- 状态映射 ---
  STATUS_MAP: {
    synced:   { label: '已同步', icon: '✓', color: '#00d68f', spin: false },
    syncing:  { label: '同步中', icon: '⟳', color: '#00b4d8', spin: true },
    pending:  { label: '待同步', icon: '↑', color: '#f59e0b', spin: false },
    offline:  { label: '离线',   icon: '⊘', color: '#94a3b8', spin: false },
    error:    { label: '同步错误', icon: '!', color: '#ef4444', spin: false },
    unconfigured: { label: '未配置', icon: '?', color: '#94a3b8', spin: false }
  },

  // --- 当前状态缓存 ---
  _currentStatus: null,
  _pollTimer: null,

  // ============================================================
  // 初始化：查询状态 + 注册监听 + 启动轮询
  // ============================================================
  init(containerId = 'sync-status-container') {
    const container = document.getElementById(containerId);
    if (!container) {
      console.warn('[SyncStatusUI] Container not found:', containerId);
      return;
    }

    // 渲染初始骨架
    this._renderSkeleton(container);

    // 查询当前状态
    this._fetchStatus();

    // 启动轮询（每 15 秒刷新一次状态）
    this._startPolling();

    console.log('[SyncStatusUI] Initialized');
  },

  // ============================================================
  // 渲染骨架 HTML
  // ============================================================
  _renderSkeleton(container) {
    container.innerHTML = `
      <div class="sync-status-bar" id="sync-status-bar">
        <div class="sync-status-indicator" id="sync-indicator">
          <span class="sync-status-icon" id="sync-icon">?</span>
          <span class="sync-status-text" id="sync-text">未配置</span>
        </div>
        <div class="sync-status-info" id="sync-info">
          <span class="sync-pending-count" id="sync-pending" style="display:none;"></span>
          <span class="sync-last-time" id="sync-time"></span>
        </div>
        <button class="sync-now-btn" id="sync-now-btn" title="立即同步">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10"></polyline>
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
          </svg>
        </button>
      </div>
    `;

    // 绑定手动同步按钮
    const syncBtn = document.getElementById('sync-now-btn');
    if (syncBtn) {
      syncBtn.addEventListener('click', () => this._triggerSync());
    }
  },

  // ============================================================
  // 从 background 查询状态
  // ============================================================
  _fetchStatus() {
    try {
      chrome.runtime.sendMessage({ action: 'GET_SYNC_STATUS' }, (response) => {
        if (chrome.runtime.lastError) {
          this._updateUI({ status: 'error', lastError: chrome.runtime.lastError.message });
          return;
        }
        if (response) {
          this._updateUI(response);
        }
      });
    } catch (e) {
      console.log('[SyncStatusUI] Fetch status failed:', e);
    }
  },

  // ============================================================
  // 触发手动同步
  // ============================================================
  _triggerSync() {
    const btn = document.getElementById('sync-now-btn');
    if (btn) {
      btn.disabled = true;
      btn.style.opacity = '0.6';
    }

    // 先显示 syncing 状态
    this._updateUI({ status: 'syncing' });

    try {
      chrome.runtime.sendMessage({ action: 'SYNC_NOW' }, (response) => {
        if (btn) {
          btn.disabled = false;
          btn.style.opacity = '1';
        }

        if (chrome.runtime.lastError) {
          this._updateUI({ status: 'error', lastError: chrome.runtime.lastError.message });
          this._showToast('同步失败：' + chrome.runtime.lastError.message);
          return;
        }

        if (response && response.success) {
          const msg = response.pushed || response.pulled
            ? `同步成功（推送 ${response.pushed?.pushed || 0} 条，拉取 ${response.pulled?.pulled || 0} 条）`
            : '同步成功';
          this._showToast(msg);
          this._fetchStatus(); // 刷新状态
        } else {
          const errMsg = response?.error || '未知错误';
          this._updateUI({ status: 'error', lastError: errMsg });
          this._showToast('同步失败：' + errMsg);
        }
      });
    } catch (e) {
      if (btn) {
        btn.disabled = false;
        btn.style.opacity = '1';
      }
      this._updateUI({ status: 'error', lastError: e.message });
    }
  },

  // ============================================================
  // 更新 UI 展示
  // ============================================================
  _updateUI(statusData) {
    this._currentStatus = statusData;

    const bar = document.getElementById('sync-status-bar');
    const icon = document.getElementById('sync-icon');
    const text = document.getElementById('sync-text');
    const pending = document.getElementById('sync-pending');
    const timeEl = document.getElementById('sync-time');
    const btn = document.getElementById('sync-now-btn');

    if (!bar || !icon || !text) return;

    // 确定显示状态
    let statusKey = statusData.status || 'offline';
    if (statusData.configured === false && statusKey !== 'syncing') {
      statusKey = 'unconfigured';
    }

    const statusInfo = this.STATUS_MAP[statusKey] || this.STATUS_MAP.offline;

    // 更新图标和文字
    icon.textContent = statusInfo.icon;
    icon.style.color = statusInfo.color;
    text.textContent = statusInfo.label;
    text.style.color = statusInfo.color;

    // 旋转动画（syncing 状态）
    if (statusInfo.spin) {
      icon.classList.add('sync-spin');
    } else {
      icon.classList.remove('sync-spin');
    }

    // 待同步条数
    if (pending) {
      if (statusData.pendingCount > 0 && statusKey !== 'synced') {
        pending.textContent = `${statusData.pendingCount} 条待同步`;
        pending.style.display = 'inline';
      } else {
        pending.style.display = 'none';
      }
    }

    // 上次同步时间
    if (timeEl) {
      if (statusData.lastSyncTime > 0) {
        timeEl.textContent = '上次同步：' + this._formatTime(statusData.lastSyncTime);
      } else if (statusKey === 'unconfigured') {
        timeEl.textContent = '点击设置飞书连接';
      } else {
        timeEl.textContent = '尚未同步';
      }
    }

    // 按钮状态
    if (btn) {
      btn.disabled = statusKey === 'syncing' || statusKey === 'unconfigured';
      btn.style.opacity = btn.disabled ? '0.4' : '1';
      btn.style.cursor = btn.disabled ? 'not-allowed' : 'pointer';
    }

    // 错误提示
    if (statusKey === 'error' && statusData.lastError) {
      bar.title = '错误详情：' + statusData.lastError;
    } else {
      bar.title = '';
    }
  },

  // ============================================================
  // 格式化时间为相对时间
  // ============================================================
  _formatTime(timestamp) {
    const diff = Date.now() - timestamp;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    const d = new Date(timestamp);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  },

  // ============================================================
  // 显示 Toast 提示
  // ============================================================
  _showToast(msg) {
    // 优先使用 content script 的 showToast
    if (typeof window !== 'undefined' && typeof window.fmShowToast === 'function') {
      window.fmShowToast(msg);
      return;
    }

    // popup 中的简易 toast
    const existing = document.querySelector('.sync-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'sync-toast';
    toast.style.cssText = `
      position: fixed; bottom: 10px; left: 50%; transform: translateX(-50%);
      background: rgba(15,15,35,0.92); backdrop-filter: blur(20px);
      border: 1px solid rgba(0,212,255,0.25); border-radius: 8px;
      padding: 8px 16px; color: #fff; font-size: 12px; z-index: 2147483647;
      box-shadow: 0 0 12px rgba(0,212,255,0.15); white-space: nowrap;
      animation: syncFadeUp 0.3s ease;
    `;
    toast.textContent = msg;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s';
      setTimeout(() => toast.remove(), 300);
    }, 2500);
  },

  // ============================================================
  // 启动轮询
  // ============================================================
  _startPolling() {
    this._stopPolling();
    this._pollTimer = setInterval(() => {
      this._fetchStatus();
    }, 15000); // 15 秒
  },

  _stopPolling() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  },

  // ============================================================
  // 接收 background 推送的状态更新
  // ============================================================
  onStatusUpdate(statusData) {
    this._updateUI(statusData);
  },

  // ============================================================
  // 销毁
  // ============================================================
  destroy() {
    this._stopPolling();
  }
};

// ============================================================
// 同步状态组件 CSS（注入到页面）
// ============================================================
const SYNC_STATUS_CSS = `
.sync-status-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  font-size: 11px;
  border-top: 1px solid rgba(0,0,0,0.05);
}
.sync-status-indicator {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.sync-status-icon {
  font-size: 14px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
}
.sync-spin {
  animation: syncSpin 1s linear infinite;
}
@keyframes syncSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.sync-status-text {
  font-weight: 500;
  white-space: nowrap;
}
.sync-status-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.sync-pending-count {
  font-size: 10px;
  color: #f59e0b;
  font-weight: 500;
}
.sync-last-time {
  font-size: 10px;
  opacity: 0.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sync-now-btn {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: rgba(0,0,0,0.04);
  color: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
  flex-shrink: 0;
}
.sync-now-btn:hover:not(:disabled) {
  background: rgba(0,180,216,0.12);
  transform: scale(1.05);
}
.sync-now-btn:disabled {
  cursor: not-allowed;
}
@keyframes syncFadeUp {
  from { opacity: 0; transform: translateX(-50%) translateY(8px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}

/* Dark mode */
.dark .sync-status-bar,
.dark-mode .sync-status-bar {
  border-top: 1px solid rgba(255,255,255,0.05);
}
.dark .sync-now-btn,
.dark-mode .sync-now-btn {
  background: rgba(255,255,255,0.05);
}
.dark .sync-now-btn:hover:not(:disabled),
.dark-mode .sync-now-btn:hover:not(:disabled) {
  background: rgba(0,212,255,0.15);
}
`;

// 注入 CSS
if (typeof document !== 'undefined') {
  const styleEl = document.createElement('style');
  styleEl.textContent = SYNC_STATUS_CSS;
  styleEl.id = 'sync-status-styles';
  if (!document.getElementById('sync-status-styles')) {
    document.head.appendChild(styleEl);
  }
}

// 导出
if (typeof self !== 'undefined') {
  self.SyncStatusUI = SyncStatusUI;
}
if (typeof window !== 'undefined') {
  window.SyncStatusUI = SyncStatusUI;
}
