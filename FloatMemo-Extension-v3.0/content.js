// FloatMemo Content Script
// 注入到所有网页，负责悬浮球和侧边面板

(function() {
  'use strict';

  if (window.__floatmemo_injected__) return;
  window.__floatmemo_injected__ = true;

  let panelOpen = false;
  let currentFilter = 'all';
  let memos = [];
  let isDragging = false;
  let dragOffset = { x: 0, y: 0 };
  let settings = null;

  // 拖拽排序相关状态
  let dragSourceId = null;       // 正在拖拽的 memo id
  let dragOverTargetId = null;   // 当前悬停目标的 memo id
  let dragOverPosition = null;   // 'before' 或 'after'，表示插入位置

  // 内联编辑相关状态
  let isEditing = false;         // 是否正在编辑中

  // 分类选择器引用
  let activeCategoryPicker = null;  // 当前打开的分类选择器 DOM

  // ========== 悬浮球 ==========
  function createFloatBall() {
    const ball = document.createElement('div');
    ball.id = 'floatmemo-ball';
    ball.style.right = '20px';
    ball.style.bottom = '100px';

    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.style.display = 'none';
    ball.appendChild(badge);

    // 内圈淡紫色圆
    const innerCircle = document.createElement('span');
    innerCircle.className = 'fm-inner-circle';
    ball.appendChild(innerCircle);

    // 笔记本图标
    const iconEl = document.createElement('span');
    iconEl.className = 'fm-ball-icon';
    ball.appendChild(iconEl);

    document.body.appendChild(ball);

    ball.addEventListener('click', (e) => {
      if (!isDragging) togglePanel();
    });

    ball.addEventListener('mousedown', startDrag);
    return ball;
  }

  function startDrag(e) {
    isDragging = false;
    const ball = document.getElementById('floatmemo-ball');
    ball.classList.add('dragging');
    const rect = ball.getBoundingClientRect();
    dragOffset.x = e.clientX - rect.left;
    dragOffset.y = e.clientY - rect.top;

    const onMove = (ev) => {
      isDragging = true;
      ball.style.left = (ev.clientX - dragOffset.x) + 'px';
      ball.style.top = (ev.clientY - dragOffset.y) + 'px';
      ball.style.right = 'auto';
      ball.style.bottom = 'auto';
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      ball.classList.remove('dragging');
      setTimeout(() => { isDragging = false; }, 100);
      snapToEdge(ball);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function snapToEdge(ball) {
    const rect = ball.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;

    let left = rect.left;
    let top = rect.top;

    if (left < vw / 2) left = margin;
    else left = vw - rect.width - margin;

    if (top < margin) top = margin;
    if (top > vh - rect.height - margin) top = vh - rect.height - margin;

    ball.style.transition = 'all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)';
    ball.style.left = left + 'px';
    ball.style.top = top + 'px';
  }

  // ========== 主题切换 ==========
  // 日间模式月亮 SVG（点击后切夜间）
  const MOON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  // 夜间模式太阳 SVG（点击后切日间）
  const SUN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';

  /** 初始化面板主题：从 storage 读取偏好并应用 */
  function initPanelTheme() {
    try {
      chrome.storage.local.get('panelTheme', (result) => {
        const panel = document.getElementById('floatmemo-panel');
        const icon = document.getElementById('fm-theme-icon');
        if (!panel || !icon) return;

        const isDark = result.panelTheme === 'dark';
        if (isDark) {
          panel.classList.add('dark-mode');
          icon.innerHTML = SUN_SVG;
        } else {
          panel.classList.remove('dark-mode');
          icon.innerHTML = MOON_SVG;
        }
      });
    } catch (e) {
      // storage 不可用时保持默认日间模式
    }
  }

  /** 切换面板主题并持久化 */
  function togglePanelTheme() {
    const panel = document.getElementById('floatmemo-panel');
    const icon = document.getElementById('fm-theme-icon');
    if (!panel || !icon) return;

    const isDark = panel.classList.toggle('dark-mode');
    icon.innerHTML = isDark ? SUN_SVG : MOON_SVG;

    try {
      chrome.storage.local.set({ panelTheme: isDark ? 'dark' : 'light' });
    } catch (e) {
      // storage 不可用时忽略
    }
  }

  // ========== 遮罩 & 面板 ==========
  function createOverlay() {
    const overlay = document.createElement('div');
    overlay.id = 'floatmemo-overlay';
    overlay.addEventListener('click', closePanel);
    document.body.appendChild(overlay);
    return overlay;
  }

  function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'floatmemo-panel';
    panel.innerHTML = `
      <div class="fm-panel-header">
        <span class="fm-panel-brand">FloatMemo</span>
        <div class="fm-header-actions">
          <button class="fm-theme-btn" id="fm-theme-toggle" title="切换主题">
            <svg id="fm-theme-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
            </svg>
          </button>
          <button class="fm-settings-btn" id="fm-settings" title="设置">&#9881;</button>
          <button class="fm-panel-close" id="fm-close">&times;</button>
        </div>
      </div>
      <div id="fm-main-view">
        <div class="fm-tabs">
          <button class="fm-tab active-all" data-filter="all">全部</button>
          <button class="fm-tab" data-filter="work">&#9679; 工作</button>
          <button class="fm-tab" data-filter="life">&#9679; 生活</button>
          <button class="fm-tab" data-filter="learn">&#9679; 学习</button>
        </div>
        <div class="fm-memo-list" id="fm-memo-list"></div>
        <!-- 同步状态栏 -->
        <div id="fm-sync-status-container"></div>
        <div class="fm-input-area">
          <input class="fm-input" id="fm-input" type="text" placeholder="快速记录，输入链接自动收藏...">
          <button class="fm-action-btn" id="fm-voice" title="语音输入">&#127908;</button>
          <button class="fm-send-btn" id="fm-send">&#10148;</button>
        </div>
      </div>
      <div id="fm-settings-view" style="display:none;flex:1;overflow-y:auto;">
        <div class="fm-settings-content">
          <div class="fm-settings-title">性格引擎</div>
          <p class="fm-settings-desc">FloatMemo 会在最合适的时机主动提醒你，无需手动设置时间。</p>

          <div class="fm-personality-card">
            <div class="fm-personality-labels">
              <span class="fm-p-label" data-p="quiet">安静</span>
              <span class="fm-p-label active" data-p="balanced">平衡</span>
              <span class="fm-p-label" data-p="aggressive">积极</span>
            </div>
            <div class="fm-personality-slider">
              <div class="fm-personality-track"></div>
              <div class="fm-personality-thumb" id="fm-p-thumb" style="left:50%"></div>
            </div>
            <div class="fm-personality-desc" id="fm-p-desc">
              智能时段 + 适度复习。学习链接按 1→2→3→5→8 天渐进提醒。
            </div>
          </div>

          <div class="fm-settings-section fm-sync-section">
            <div class="fm-settings-section-title">数据同步</div>
            <div class="fm-sync-row">
              <button class="fm-sync-btn fm-export-btn" id="fm-export-data" title="导出为 JSON 备份">导出数据</button>
              <button class="fm-sync-btn fm-import-btn" id="fm-import-data" title="从 JSON 备份恢复">导入数据</button>
              <input type="file" class="fm-file-input" id="fm-file-input" accept=".json">
            </div>
            <div class="fm-sync-hint">导出或导入 JSON 备份文件，可在不同设备间迁移数据。</div>
            <div class="fm-sync-row" style="margin-top: 10px;">
              <button class="fm-sync-btn fm-feishu-btn" id="fm-feishu-settings" title="配置飞书多维表格同步">飞书同步设置</button>
            </div>
            <div class="fm-sync-hint">连接飞书多维表格，实现跨端实时同步（免费）。</div>
          </div>

          <div class="fm-settings-section">
            <div class="fm-settings-section-title">场景感知时段</div>
            <div class="fm-slot-row">
              <span class="fm-slot-dot work"></span>
              <span class="fm-slot-name">工作备忘</span>
              <span class="fm-slot-range">工作日 9:00 - 18:00</span>
            </div>
            <div class="fm-slot-row">
              <span class="fm-slot-dot learn"></span>
              <span class="fm-slot-name">学习备忘</span>
              <span class="fm-slot-range">晚间 20:00 - 23:00 · 周末全天</span>
            </div>
            <div class="fm-slot-row">
              <span class="fm-slot-dot life"></span>
              <span class="fm-slot-name">生活备忘</span>
              <span class="fm-slot-range">早晚 7:00-9:00 / 18:00-21:00</span>
            </div>
          </div>

          <div class="fm-settings-section">
            <div class="fm-settings-section-title">免打扰</div>
            <label class="fm-toggle-row">
              <span class="fm-toggle-text">开启免打扰</span>
              <input type="checkbox" class="fm-toggle" id="fm-dnd-toggle">
              <span class="fm-toggle-slider"></span>
            </label>
            <div class="fm-dnd-range" id="fm-dnd-range">
              <input type="time" class="fm-time-input" id="fm-dnd-start" value="23:00">
              <span class="fm-time-sep">至</span>
              <input type="time" class="fm-time-input" id="fm-dnd-end" value="08:00">
            </div>
          </div>

          <div class="fm-settings-section">
            <div class="fm-settings-section-title">高级</div>
            <label class="fm-toggle-row">
              <span class="fm-toggle-text">斐波那契复习（学习链接专用）</span>
              <input type="checkbox" class="fm-toggle" id="fm-fib-toggle" checked>
              <span class="fm-toggle-slider"></span>
            </label>
            <div class="fm-hint">收藏的学习链接会在 1→2→3→5→8→13→21 天后自动提醒复习，打开后重置。</div>
          </div>

          <button class="fm-save-settings-btn" id="fm-save-settings">保存设置</button>
        </div>
      </div>
    `;
    document.body.appendChild(panel);

    // 关闭面板
    document.getElementById('fm-close').addEventListener('click', closePanel);

    // 主题切换
    initPanelTheme();
    document.getElementById('fm-theme-toggle').addEventListener('click', togglePanelTheme);

    // 设置按钮
    document.getElementById('fm-settings').addEventListener('click', toggleSettingsView);

    // 备忘输入
    document.getElementById('fm-send').addEventListener('click', addMemo);
    document.getElementById('fm-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addMemo();
    });
    document.getElementById('fm-voice').addEventListener('click', () => {
      showToast('语音输入功能开发中...');
    });

    // 标签切换
    panel.querySelectorAll('.fm-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        currentFilter = tab.dataset.filter;
        panel.querySelectorAll('.fm-tab').forEach(t => t.className = 'fm-tab');
        tab.classList.add('active-' + currentFilter);
        renderMemos();
      });
    });

    // 性格滑块交互
    initPersonalitySlider();

    // 保存设置
    document.getElementById('fm-save-settings').addEventListener('click', saveSettingsFromUI);

    // 数据同步：导出 / 导入
    initSyncButtons();

    // 飞书同步设置按钮
    const feishuBtn = document.getElementById('fm-feishu-settings');
    if (feishuBtn) {
      feishuBtn.addEventListener('click', () => {
        try { chrome.runtime.sendMessage({ action: 'OPEN_FEISHU_SETTINGS' }); } catch(e) {}
        showToast('请在弹出的设置页中配置飞书连接');
      });
    }

    // 初始化同步状态 UI
    try {
      if (typeof SyncStatusUI !== 'undefined') {
        SyncStatusUI.init('fm-sync-status-container');
      }
    } catch(e) {
      console.log('[FloatMemo] SyncStatusUI init:', e);
    }

    return panel;
  }

  // ========== 设置面板交互 ==========
  function toggleSettingsView() {
    const mainView = document.getElementById('fm-main-view');
    const settingsView = document.getElementById('fm-settings-view');
    const settingsBtn = document.getElementById('fm-settings');

    if (settingsView.style.display === 'none') {
      mainView.style.display = 'none';
      settingsView.style.display = 'flex';
      settingsBtn.classList.add('active');
      loadSettingsToUI();
    } else {
      mainView.style.display = 'flex';
      settingsView.style.display = 'none';
      settingsBtn.classList.remove('active');
    }
  }

  function initPersonalitySlider() {
    const labels = document.querySelectorAll('.fm-p-label');
    const thumb = document.getElementById('fm-p-thumb');
    const desc = document.getElementById('fm-p-desc');

    const descMap = {
      quiet: '减少打扰，只提醒今天到期的备忘。学习链接复习间隔翻倍。',
      balanced: '智能时段 + 适度复习。学习链接按 1→2→3→5→8 天渐进提醒。',
      aggressive: '高频复习，主动打断。学习链接复习间隔减半，更快推进。'
    };

    const posMap = { quiet: '0%', balanced: '50%', aggressive: '100%' };

    labels.forEach(label => {
      label.addEventListener('click', () => {
        labels.forEach(l => l.classList.remove('active'));
        label.classList.add('active');
        const p = label.dataset.p;
        thumb.style.left = posMap[p];
        desc.textContent = descMap[p];
      });
    });
  }

  function loadSettingsToUI() {
    chrome.runtime.sendMessage({ action: 'GET_SETTINGS' }, (response) => {
      if (chrome.runtime.lastError || !response || !response.settings) return;
      settings = response.settings;

      // 性格
      const p = settings.personality || 'balanced';
      document.querySelectorAll('.fm-p-label').forEach(l => {
        l.classList.toggle('active', l.dataset.p === p);
      });
      document.getElementById('fm-p-thumb').style.left =
        { quiet: '0%', balanced: '50%', aggressive: '100%' }[p];
      const descMap = {
        quiet: '减少打扰，只提醒今天到期的备忘。学习链接复习间隔翻倍。',
        balanced: '智能时段 + 适度复习。学习链接按 1→2→3→5→8 天渐进提醒。',
        aggressive: '高频复习，主动打断。学习链接复习间隔减半，更快推进。'
      };
      document.getElementById('fm-p-desc').textContent = descMap[p];

      // 免打扰
      const dnd = settings.doNotDisturb || { enabled: false, start: '23:00', end: '08:00' };
      document.getElementById('fm-dnd-toggle').checked = dnd.enabled;
      document.getElementById('fm-dnd-start').value = dnd.start;
      document.getElementById('fm-dnd-end').value = dnd.end;

      // 斐波那契
      document.getElementById('fm-fib-toggle').checked = settings.fibonacciReview !== false;
    });
  }

  function saveSettingsFromUI() {
    const pLabel = document.querySelector('.fm-p-label.active');
    const personality = pLabel ? pLabel.dataset.p : 'balanced';

    const newSettings = {
      personality: personality,
      doNotDisturb: {
        enabled: document.getElementById('fm-dnd-toggle').checked,
        start: document.getElementById('fm-dnd-start').value,
        end: document.getElementById('fm-dnd-end').value
      },
      fibonacciReview: document.getElementById('fm-fib-toggle').checked
    };

    chrome.runtime.sendMessage({ action: 'SAVE_SETTINGS', settings: newSettings }, (response) => {
      if (chrome.runtime.lastError) {
        showToast('保存失败');
        return;
      }
      showToast('设置已保存');
      // 切回主视图
      toggleSettingsView();
    });
  }

  // ========== 数据同步：导出 / 导入 ==========
  function initSyncButtons() {
    const exportBtn = document.getElementById('fm-export-data');
    const importBtn = document.getElementById('fm-import-data');
    const fileInput = document.getElementById('fm-file-input');
    if (!exportBtn || !importBtn || !fileInput) return;

    // 导出数据
    exportBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'EXPORT_DATA' }, (response) => {
        if (chrome.runtime.lastError) {
          showToast('导出失败');
          return;
        }
        if (response && response.success) {
          showToast('已开始下载备份文件');
        } else {
          showToast('导出失败');
        }
      });
    });

    // 导入数据：点击按钮触发文件选择
    importBtn.addEventListener('click', () => {
      fileInput.click();
    });

    // 文件选择后读取并发送给 background
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const jsonData = JSON.parse(ev.target.result);
          chrome.runtime.sendMessage({ action: 'IMPORT_DATA', data: jsonData }, (response) => {
            if (chrome.runtime.lastError) {
              showToast('导入失败');
              return;
            }
            if (response && response.success) {
              showToast('导入成功，共恢复 ' + response.count + ' 条备忘');
              loadMemos();
            } else {
              showToast('导入失败：' + (response?.error || '未知错误'));
            }
          });
        } catch (err) {
          showToast('文件解析失败，请检查 JSON 格式');
        }
        // 重置 input，允许重复选择同一文件
        fileInput.value = '';
      };
      reader.readAsText(file);
    });
  }

  // ========== 面板开关 ==========
  function togglePanel() {
    let panel = document.getElementById('floatmemo-panel');
    let overlay = document.getElementById('floatmemo-overlay');

    if (!panel) panel = createPanel();
    if (!overlay) overlay = createOverlay();

    panelOpen = !panelOpen;

    if (panelOpen) {
      document.getElementById('floatmemo-panel').classList.add('open');
      document.getElementById('floatmemo-overlay').classList.add('open');
      loadMemos();
    } else {
      closePanel();
    }
  }

  function closePanel() {
    panelOpen = false;
    const panel = document.getElementById('floatmemo-panel');
    const overlay = document.getElementById('floatmemo-overlay');
    if (panel) panel.classList.remove('open');
    if (overlay) overlay.classList.remove('open');
    // 确保回到主视图
    const mainView = document.getElementById('fm-main-view');
    const settingsView = document.getElementById('fm-settings-view');
    const settingsBtn = document.getElementById('fm-settings');
    if (mainView && settingsView) {
      mainView.style.display = 'flex';
      settingsView.style.display = 'none';
    }
    if (settingsBtn) settingsBtn.classList.remove('active');
  }

  // ========== 数据操作 ==========
  function loadMemos() {
    try {
      chrome.runtime.sendMessage({ action: 'GET_MEMOS' }, (response) => {
        if (chrome.runtime.lastError) return;
        if (response && response.memos) {
          memos = response.memos;
          renderMemos();
          updateBadge();
        }
      });
    } catch (e) {}
  }

  function addMemo() {
    const input = document.getElementById('fm-input');
    if (!input) return;
    const text = input.value.trim();
    if (!text) {
      showToast('请输入备忘内容');
      return;
    }

    const urlMatch = text.match(/(https?:\/\/[^\s]+)/);
    const url = urlMatch ? urlMatch[1] : null;
    const displayText = url ? (text.replace(url, '').trim() || '学习链接') : text;

    const sendBtn = document.getElementById('fm-send');
    if (sendBtn) sendBtn.disabled = true;

    try {
      chrome.runtime.sendMessage({
        action: 'SAVE_MEMO',
        text: displayText,
        url: url
      }, (response) => {
        if (chrome.runtime.lastError) {
          showToast('保存失败，请重试');
        } else if (response && response.success) {
          input.value = '';
          showToast('已保存 · 智能提醒已开启');
          if (response.memos) {
            memos = response.memos;
            renderMemos();
            updateBadge();
          } else {
            loadMemos();
          }
        } else {
          showToast('保存失败');
        }
        if (sendBtn) sendBtn.disabled = false;
      });
    } catch (e) {
      showToast('保存出错');
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  function deleteMemo(memoId) {
    try {
      chrome.runtime.sendMessage({ action: 'DELETE_MEMO', id: memoId }, (response) => {
        if (chrome.runtime.lastError) return;
        if (response && response.success) {
          loadMemos();
          showToast('已删除');
        }
      });
    } catch (e) {}
  }

  // ========== 渲染 ==========
  function renderMemos() {
    // 关闭可能残留的分类选择器
    closeCategoryPicker();

    const list = document.getElementById('fm-memo-list');
    if (!list) return;

    const filtered = currentFilter === 'all'
      ? [...memos]
      : memos.filter(m => m.category === currentFilter);

    // 功能4：已完成置底排序（已完成项目之间保持原有顺序）
    filtered.sort((a, b) => {
      if (a.completed === b.completed) return 0;
      return a.completed ? 1 : -1;
    });

    if (filtered.length === 0) {
      list.innerHTML = '<div class="fm-empty">暂无备忘，开始记录吧 &#9997;</div>';
      return;
    }

    const categoryMap = {
      work: { label: '工作', color: '#00d4ff' },
      life: { label: '生活', color: '#00ff88' },
      learn: { label: '学习', color: '#a855f7' }
    };

    list.innerHTML = filtered.map(m => {
      const cat = categoryMap[m.category] || categoryMap.work;
      const isLearnLink = m.category === 'learn' && m.url;
      const archived = m.archived ? '<span class="fm-archived-badge">已归档</span>' : '';
      const checked = m.completed ? 'checked' : '';
      const completedClass = m.completed ? 'completed' : '';
      return `
        <div class="fm-memo-item ${m.archived ? 'archived' : ''} ${completedClass}" data-id="${m.id}" draggable="true">
          <label class="fm-checkbox-wrap" data-check-id="${m.id}">
            <input type="checkbox" class="fm-checkbox" ${checked}>
            <span class="fm-checkmark"></span>
          </label>
          <div class="fm-color-bar ${m.category}"></div>
          <div style="flex:1;min-width:0;">
            <div class="fm-memo-text" data-memo-id="${m.id}">${escapeHtml(m.text)} ${archived}</div>
            ${isLearnLink ? '<div class="fm-memo-link"><a href="' + escapeHtml(m.url) + '" target="_blank" onclick="event.stopPropagation()">' + escapeHtml(m.url) + '</a></div>' : ''}
            ${m.remind ? '<div style="font-size:10px;color:#00d4ff;opacity:0.6;margin-top:3px;">&#128276; ' + escapeHtml(m.remind) + '</div>' : ''}
          </div>
          <span class="fm-memo-tag ${m.category}" data-tag-id="${m.id}">${cat.label}</span>
          <button class="fm-memo-del" data-del-id="${m.id}" title="删除">&#10005;</button>
          <button class="fm-memo-bell" data-bell-id="${m.id}" title="设置提醒">&#128276;</button>
        </div>
      `;
    }).join('');

    // ---- 绑定事件 ----

    // 完成复选框
    list.querySelectorAll('.fm-checkbox-wrap').forEach(wrap => {
      wrap.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleComplete(parseInt(wrap.dataset.checkId));
      });
    });

    // 删除按钮
    list.querySelectorAll('.fm-memo-del').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteMemo(parseInt(btn.dataset.delId));
      });
    });

    // 提醒按钮
    list.querySelectorAll('.fm-memo-bell').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        setReminder(parseInt(btn.dataset.bellId));
      });
    });

    // ========== 功能1：拖拽排序 ==========
    initDragSort(list);

    // ========== 功能2：内联编辑 ==========
    initInlineEdit(list);

    // ========== 功能3：分类更改 ==========
    initCategoryChange(list);
  }

  // ========== 拖拽排序 ==========
  function initDragSort(list) {
    const items = list.querySelectorAll('.fm-memo-item');

    items.forEach(item => {
      // dragstart：记录拖拽源，添加半透明样式
      item.addEventListener('dragstart', (e) => {
        // 如果正在编辑，禁止拖拽
        if (isEditing) {
          e.preventDefault();
          return;
        }
        dragSourceId = parseInt(item.dataset.id);
        item.classList.add('fm-dragging');
        // 设置拖拽数据（必需）
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(dragSourceId));
      });

      // dragover：计算插入位置，显示指示器
      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';

        const targetId = parseInt(item.dataset.id);
        if (targetId === dragSourceId) return;

        // 判断鼠标在目标元素的上半部还是下半部
        const rect = item.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        const position = e.clientY < midY ? 'before' : 'after';

        // 移除之前的高亮指示器
        clearDragIndicators(list);

        // 在目标位置显示指示器
        dragOverTargetId = targetId;
        dragOverPosition = position;
        item.classList.add(position === 'before' ? 'fm-drag-over-before' : 'fm-drag-over-after');
      });

      // dragleave：移除指示器
      item.addEventListener('dragleave', () => {
        item.classList.remove('fm-drag-over-before', 'fm-drag-over-after');
      });

      // dragend：执行排序并清理
      item.addEventListener('dragend', () => {
        item.classList.remove('fm-dragging');
        clearDragIndicators(list);

        if (dragSourceId === null || dragOverTargetId === null) {
          dragSourceId = null;
          dragOverTargetId = null;
          dragOverPosition = null;
          return;
        }

        // 获取当前列表中的 id 顺序
        const currentItemEls = list.querySelectorAll('.fm-memo-item');
        const orderedIds = Array.from(currentItemEls).map(el => parseInt(el.dataset.id));

        // 移除拖拽源 id
        const sourceIdx = orderedIds.indexOf(dragSourceId);
        if (sourceIdx !== -1) orderedIds.splice(sourceIdx, 1);

        // 找到目标 id 的新位置
        let targetIdx = orderedIds.indexOf(dragOverTargetId);
        if (targetIdx !== -1) {
          // 根据插入位置偏移
          if (dragOverPosition === 'after') targetIdx += 1;
          orderedIds.splice(targetIdx, 0, dragSourceId);
        } else {
          // 找不到目标（不应发生），把源放回原位
          orderedIds.splice(sourceIdx, 0, dragSourceId);
        }

        // 发送重排序消息
        try {
          chrome.runtime.sendMessage({ action: 'REORDER_MEMOS', orderedIds: orderedIds }, (response) => {
            if (chrome.runtime.lastError) return;
            if (response && response.success) {
              loadMemos();
            }
          });
        } catch (e) {}

        dragSourceId = null;
        dragOverTargetId = null;
        dragOverPosition = null;
      });

      // drop：防止默认行为
      item.addEventListener('drop', (e) => {
        e.preventDefault();
      });
    });
  }

  /** 清除所有拖拽指示器样式 */
  function clearDragIndicators(list) {
    list.querySelectorAll('.fm-drag-over-before, .fm-drag-over-after').forEach(el => {
      el.classList.remove('fm-drag-over-before', 'fm-drag-over-after');
    });
  }

  // ========== 内联编辑 ==========
  function initInlineEdit(list) {
    list.querySelectorAll('.fm-memo-text').forEach(textEl => {
      // 双击进入编辑模式
      textEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (isEditing) return;
        startInlineEdit(textEl);
      });
    });
  }

  /** 将文本元素替换为编辑框 */
  function startInlineEdit(textEl) {
    const memoId = parseInt(textEl.dataset.memoId);
    const originalText = textEl.textContent.trim();

    // 查找对应的 memo 获取完整数据
    const memo = memos.find(m => m.id === memoId);
    if (!memo) return;

    isEditing = true;

    // 保存原始内容（包含已归档标签等子元素）
    const originalHTML = textEl.innerHTML;

    // 根据文本长度决定用 input 还是 textarea
    const useTextarea = originalText.length > 40;
    const editEl = document.createElement(useTextarea ? 'textarea' : 'input');
    editEl.className = 'fm-edit-input';
    editEl.value = memo.text; // 使用原始文本（不含已归档标签）

    if (useTextarea) {
      editEl.rows = 2;
      editEl.style.resize = 'none';
    }

    // 清空并插入编辑框
    textEl.textContent = '';
    textEl.appendChild(editEl);
    editEl.focus();
    editEl.select();

    let saved = false;

    /** 保存编辑 */
    const save = () => {
      if (saved) return;
      saved = true;
      isEditing = false;
      const newText = editEl.value.trim();
      if (newText && newText !== memo.text) {
        try {
          chrome.runtime.sendMessage({ action: 'UPDATE_MEMO', id: memoId, text: newText }, (response) => {
            if (chrome.runtime.lastError) {
              // 保存失败，恢复原文
              textEl.innerHTML = originalHTML;
              return;
            }
            if (response && response.success) {
              // 保存成功，刷新列表
              loadMemos();
            } else {
              textEl.innerHTML = originalHTML;
            }
          });
        } catch (e) {
          textEl.innerHTML = originalHTML;
        }
      } else {
        // 文本未改变或为空，恢复原文
        textEl.innerHTML = originalHTML;
      }
    };

    /** 取消编辑 */
    const cancel = () => {
      if (saved) return;
      saved = true;
      isEditing = false;
      textEl.innerHTML = originalHTML;
    };

    // Enter 保存（textarea 中 Shift+Enter 换行，Enter 保存）
    editEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (!useTextarea || !e.shiftKey)) {
        e.preventDefault();
        save();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    });

    // 失焦保存
    editEl.addEventListener('blur', () => {
      // 延迟执行，避免和点击事件冲突
      setTimeout(save, 100);
    });
  }

  // ========== 分类更改 ==========
  function initCategoryChange(list) {
    list.querySelectorAll('.fm-memo-tag').forEach(tagEl => {
      tagEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isEditing) return;
        toggleCategoryPicker(tagEl);
      });
    });
  }

  /** 显示或关闭分类选择器 */
  function toggleCategoryPicker(tagEl) {
    // 如果已有打开的选择器
    if (activeCategoryPicker) {
      // 如果点击的是同一个标签，切换关闭
      if (tagEl._pickerAttached) {
        closeCategoryPicker();
        return;
      }
      // 不是同一个标签，先关闭旧的
      closeCategoryPicker();
    }

    const memoId = parseInt(tagEl.dataset.tagId);
    const memo = memos.find(m => m.id === memoId);
    if (!memo) return;

    // 获取标签位置，用于定位选择器
    const rect = tagEl.getBoundingClientRect();

    // 创建选择器浮层
    const picker = document.createElement('div');
    picker.className = 'fm-category-picker';
    picker.innerHTML = `
      <div class="fm-category-option work" data-category="work">
        <span class="fm-category-dot work"></span>工作
      </div>
      <div class="fm-category-option life" data-category="life">
        <span class="fm-category-dot life"></span>生活
      </div>
      <div class="fm-category-option learn" data-category="learn">
        <span class="fm-category-dot learn"></span>学习
      </div>
    `;

    // 定位：在标签上方
    picker.style.position = 'fixed';
    // 先加入 DOM 获取高度，再精确定位
    document.body.appendChild(picker);
    const pickerHeight = picker.offsetHeight;
    picker.style.top = (rect.top - pickerHeight - 6) + 'px';
    picker.style.left = (rect.left + rect.width / 2 - picker.offsetWidth / 2) + 'px';

    // 根据面板当前主题，给选择器添加深色模式类
    const panel = document.getElementById('floatmemo-panel');
    if (panel && panel.classList.contains('dark-mode')) {
      picker.classList.add('dark-mode-fallback');
    }

    // 标记当前分类
    const currentOption = picker.querySelector(`.fm-category-option.${memo.category}`);
    if (currentOption) currentOption.classList.add('active');

    // 如果选择器超出视口顶部，改为显示在下方
    if (parseInt(picker.style.top) < 4) {
      picker.style.top = (rect.bottom + 6) + 'px';
    }

    // 点击分类选项
    picker.querySelectorAll('.fm-category-option').forEach(option => {
      option.addEventListener('click', (e) => {
        e.stopPropagation();
        const newCategory = option.dataset.category;
        if (newCategory === memo.category) {
          // 分类未变，直接关闭
          closeCategoryPicker();
          return;
        }
        try {
          chrome.runtime.sendMessage({ action: 'UPDATE_MEMO', id: memoId, category: newCategory }, (response) => {
            if (chrome.runtime.lastError) return;
            if (response && response.success) {
              closeCategoryPicker();
              loadMemos();
            }
          });
        } catch (e) {}
      });
    });

    activeCategoryPicker = picker;
    tagEl._pickerAttached = true;
  }

  /** 关闭分类选择器 */
  function closeCategoryPicker() {
    if (activeCategoryPicker) {
      activeCategoryPicker.remove();
      activeCategoryPicker = null;
    }
    // 清除所有标签的标记
    document.querySelectorAll('.fm-memo-tag').forEach(t => {
      t._pickerAttached = false;
    });
  }

  function toggleComplete(memoId) {
    try {
      chrome.runtime.sendMessage({ action: 'TOGGLE_COMPLETE', id: memoId }, (response) => {
        if (chrome.runtime.lastError) return;
        if (response && response.success) {
          loadMemos();
          showToast(response.completed ? '已完成 ✓' : '已恢复');
        }
      });
    } catch (e) {}
  }

  function setReminder(memoId) {
    const times = ['15分钟后', '1小时后', '今天 18:00', '明天 9:00'];
    const time = times[Math.floor(Math.random() * times.length)];

    try {
      chrome.runtime.sendMessage({ action: 'SET_REMIND', id: memoId, time: time }, (response) => {
        if (chrome.runtime.lastError) return;
        if (response && response.success) {
          loadMemos();
          showToast('已设置提醒：' + time);
        }
      });
    } catch (e) {}
  }

  function updateBadge() {
    const ball = document.getElementById('floatmemo-ball');
    if (!ball) return;
    const badge = ball.querySelector('.badge');
    const count = memos.filter(m => !m.archived).length;
    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : count;
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  }

  // ========== 工具函数 ==========
  function showToast(msg) {
    const existing = document.querySelector('.fm-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'fm-toast';
    toast.style.cssText = `
      position: fixed; bottom: 100px; left: 50%; transform: translateX(-50%);
      background: rgba(15,15,35,0.92); backdrop-filter: blur(20px);
      border: 1px solid rgba(0,212,255,0.25); border-radius: 10px;
      padding: 10px 20px; color: #fff; font-size: 13px; z-index: 2147483647;
      box-shadow: 0 0 20px rgba(0,212,255,0.15);
      font-family: -apple-system, BlinkMacSystemFont, 'Microsoft YaHei', sans-serif;
      animation: fmFadeUp 0.3s ease;
    `;
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s';
      setTimeout(() => toast.remove(), 300);
    }, 2000);
  }

  // 暴露 showToast 供 sync-status.js 使用
  window.fmShowToast = showToast;

  function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // ========== 全局事件：点击外部关闭分类选择器 ==========
  document.addEventListener('click', (e) => {
    if (activeCategoryPicker && !activeCategoryPicker.contains(e.target)) {
      // 如果点击的不是分类标签，关闭选择器
      if (!e.target.closest('.fm-memo-tag')) {
        closeCategoryPicker();
      }
    }
  });

  // ========== 监听 background 消息 ==========
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'REFRESH_MEMOS') {
      loadMemos();
      sendResponse({ ok: true });
    }
    if (request.action === 'TOGGLE_PANEL') {
      togglePanel();
      sendResponse({ ok: true });
    }
    if (request.action === 'SYNC_STATUS_UPDATE') {
      // 同步状态更新：刷新 SyncStatusUI
      if (typeof SyncStatusUI !== 'undefined' && request.data) {
        SyncStatusUI.onStatusUpdate(request.data);
      }
      sendResponse({ ok: true });
    }
  });

  // ========== 初始化 ==========
  createFloatBall();

  const style = document.createElement('style');
  style.textContent = `
    @keyframes fmFadeUp {
      from { opacity: 0; transform: translateX(-50%) translateY(10px); }
      to { opacity: 1; transform: translateX(-50%) translateY(0); }
    }
  `;
  document.head.appendChild(style);

})();
