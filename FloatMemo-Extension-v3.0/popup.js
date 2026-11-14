// ===== 当前分类筛选状态（'all' | 'work' | 'life' | 'learn'） =====
var currentFilter = 'all';

// ===== 分类筛选：更新 stat-card 高亮 =====
function updateFilterUI() {
  var cards = document.querySelectorAll('.stat-card');
  for (var i = 0; i < cards.length; i++) {
    var card = cards[i];
    var cat = card.getAttribute('data-filter');
    if (currentFilter === 'all') {
      // 全部显示时，所有卡片不高亮
      card.classList.remove('active');
    } else {
      // 按分类筛选时，匹配的卡片高亮
      if (cat === currentFilter) {
        card.classList.add('active');
      } else {
        card.classList.remove('active');
      }
    }
  }
  // 持久化筛选状态到 localStorage
  try { localStorage.setItem('floatmemo_filter', currentFilter); } catch(e) {}
}

// ===== 分类筛选：切换筛选 =====
function toggleFilter(cat) {
  if (currentFilter === cat) {
    // 再次点击同一个分类 → 取消筛选，显示全部
    currentFilter = 'all';
  } else {
    currentFilter = cat;
  }
  updateFilterUI();
  // 重新加载数据以刷新列表
  loadData();
}

// ===== 分类筛选：绑定 stat-card 点击事件 =====
function bindFilterEvents() {
  var cards = document.querySelectorAll('.stat-card[data-filter]');
  for (var i = 0; i < cards.length; i++) {
    cards[i].addEventListener('click', function() {
      var cat = this.getAttribute('data-filter');
      if (cat) toggleFilter(cat);
    });
  }
}

// ===== 主题切换 =====
var moonSVG = '<svg viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z"/></svg>';
var sunSVG = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';

function applyTheme(theme) {
  var body = document.body;
  var icon = document.getElementById('theme-icon');
  if (theme === 'dark') {
    body.className = 'dark';
    icon.innerHTML = sunSVG;
  } else {
    body.className = 'light';
    icon.innerHTML = moonSVG;
  }
}

function toggleTheme() {
  var body = document.body;
  var newTheme = body.classList.contains('dark') ? 'light' : 'dark';
  applyTheme(newTheme);
  try {
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.set({ popupTheme: newTheme });
    }
  } catch(e) {}
}

// ===== 初始化 =====
(function() {
  // 读取保存的主题
  try {
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.get('popupTheme', function(data) {
        applyTheme(data.popupTheme || 'light');
      });
    }
  } catch(e) {}

  // 恢复上次分类筛选状态
  try {
    var savedFilter = localStorage.getItem('floatmemo_filter');
    if (savedFilter === 'work' || savedFilter === 'life' || savedFilter === 'learn' || savedFilter === 'all') {
      currentFilter = savedFilter;
    }
  } catch(e) {}

  // 绑定分类筛选事件
  bindFilterEvents();

  // 加载数据
  try {
    loadData();
  } catch(e) {
    console.log('[FloatMemo] Popup load failed:', e);
  }

  // 主题切换
  document.getElementById('btn-theme').addEventListener('click', toggleTheme);

  // 快速添加
  document.getElementById('quick-send').addEventListener('click', function() {
    addMemo();
  });
  document.getElementById('quick-input').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') addMemo();
  });

  // 打开新标签页
  document.getElementById('btn-newtab').addEventListener('click', function() {
    try { chrome.tabs.create({ url: 'chrome://newtab' }); } catch(e) {}
  });

  // 设置按钮
  document.getElementById('btn-settings').addEventListener('click', function() {
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
        if (tabs && tabs[0]) {
          chrome.tabs.sendMessage(tabs[0].id, { action: 'TOGGLE_PANEL' }, function() {
            window.close();
          });
        }
      });
    } catch(e) {}
  });

  // 飞书同步设置
  var btnFeishu = document.getElementById('btn-feishu-settings');
  if (btnFeishu) {
    btnFeishu.addEventListener('click', function() {
      try { chrome.tabs.create({ url: 'feishu-settings.html' }); } catch(e) {}
    });
  }

  // 初始化同步状态 UI
  try {
    if (typeof SyncStatusUI !== 'undefined') {
      SyncStatusUI.init('sync-status-container');
    }
  } catch(e) {
    console.log('[FloatMemo] SyncStatusUI init:', e);
  }
})();

// ===== chrome.runtime 相关函数 =====
function loadData() {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    chrome.runtime.sendMessage({ action: 'GET_MEMOS' }, function(response) {
      if (chrome.runtime.lastError) return;
      if (response && response.memos) renderPopup(response.memos, currentFilter);
    });
  } catch(e) { console.log('[FloatMemo] loadData:', e); }
}

function addMemo() {
  var input = document.getElementById('quick-input');
  var text = (input.value || '').trim();
  if (!text) return;
  input.value = '';

  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    chrome.runtime.sendMessage({ action: 'SAVE_MEMO', text: text, url: null }, function(res) {
      if (chrome.runtime.lastError) return;
      broadcastRefresh();
      loadData();
    });
  } catch(e) { console.log('[FloatMemo] addMemo:', e); }
}

function broadcastRefresh() {
  try {
    chrome.tabs.query({}, function(tabs) {
      if (tabs) {
        tabs.forEach(function(tab) {
          try { chrome.tabs.sendMessage(tab.id, { action: 'REFRESH_MEMOS' }); } catch(e) {}
        });
      }
    });
  } catch(e) {}
}

function renderPopup(memos, filter) {
  // filter 参数：'all' | 'work' | 'life' | 'learn'，默认 'all'
  filter = filter || 'all';

  // 更新统计数字（始终统计全部未完成/未归档的备忘）
  var counts = { work: 0, life: 0, learn: 0 };
  for (var i = 0; i < memos.length; i++) {
    var m = memos[i];
    if (!m.completed && !m.archived && counts[m.category] !== undefined) counts[m.category]++;
  }
  document.getElementById('count-work').textContent = counts.work;
  document.getElementById('count-life').textContent = counts.life;
  document.getElementById('count-learn').textContent = counts.learn;

  // 更新 stat-card 高亮状态
  updateFilterUI();

  // 获取未归档的备忘，并按分类筛选（包含已完成项）
  var recent = [];
  for (var i = 0; i < memos.length; i++) {
    var m = memos[i];
    if (m.archived) continue;
    // 如果指定了分类筛选，只保留匹配的备忘
    if (filter !== 'all' && m.category !== filter) continue;
    recent.push(m);
  }

  // 已完成置底：未完成在前，已完成在后
  recent.sort(function(a, b) {
    if (a.completed === b.completed) return 0;
    return a.completed ? 1 : -1;
  });

  // 最多显示 8 条
  if (recent.length > 8) recent = recent.slice(0, 8);

  if (recent.length === 0) {
    var emptyMsg = filter === 'all' ? '暂无备忘，开始记录吧' : '该分类下暂无备忘';
    var list = document.getElementById('memo-list');
    list.innerHTML = '<div class="empty">' + emptyMsg + '</div>';
    return;
  }

  var catLabels = { work: '工作', life: '生活', learn: '学习' };
  var html = '';
  for (var i = 0; i < recent.length; i++) {
    var m = recent[i];
    var done = m.completed ? 'checked' : '';
    var doneClass = m.completed ? 'completed' : '';
    html += '<div class="memo-item ' + doneClass + '" data-id="' + m.id + '" draggable="true"><div class="m-checkbox ' + done + '" data-id="' + m.id + '"></div><div class="m-bar ' + m.category + '"></div><div class="m-text">' + escapeHtml(m.text) + '</div><span class="m-tag ' + m.category + '" data-tag-id="' + m.id + '">' + (catLabels[m.category] || '') + '</span><button class="memo-del-btn" data-del-id="' + m.id + '" title="删除">&times;</button></div>';
  }
  var list = document.getElementById('memo-list');
  list.innerHTML = html;

  // 绑定打勾完成事件
  var boxes = list.querySelectorAll('.m-checkbox');
  for (var i = 0; i < boxes.length; i++) {
    boxes[i].addEventListener('click', function(e) {
      e.stopPropagation();
      var id = parseInt(this.dataset.id);
      try {
        chrome.runtime.sendMessage({ action: 'TOGGLE_COMPLETE', id: id }, function(res) {
          if (res && res.success) { broadcastRefresh(); loadData(); }
        });
      } catch(e) {}
    });
  }

  // 绑定内联编辑事件：双击文本进入编辑模式
  bindPopupInlineEdit(list);

  // 绑定分类更改事件：点击分类标签弹出选择器
  bindPopupCategoryPicker(list);

  // 绑定拖拽排序事件
  bindPopupDragSort(list, memos);

  // 绑定删除按钮事件
  var delBtns = list.querySelectorAll('.memo-del-btn');
  for (var i = 0; i < delBtns.length; i++) {
    delBtns[i].addEventListener('click', function(e) {
      e.stopPropagation();
      var id = parseInt(this.dataset.delId);
      if (!window.confirm('确定删除这条备忘吗？')) return;
      try {
        chrome.runtime.sendMessage({ action: 'DELETE_MEMO', id: id }, function(res) {
          if (res && res.success) {
            broadcastRefresh();
            loadData();
          }
        });
      } catch(e) {}
    });
  }
}

/**
 * 弹窗 - 内联编辑：双击文本进入编辑，Enter/blur 保存，Escape 取消
 */
function bindPopupInlineEdit(list) {
  var texts = list.querySelectorAll('.m-text');
  for (var i = 0; i < texts.length; i++) {
    texts[i].addEventListener('dblclick', function(e) {
      e.stopPropagation();
      var textEl = this;
      // 如果已经在编辑中，不重复触发
      if (textEl.querySelector('.m-edit-input')) return;

      var itemEl = textEl.closest('.memo-item');
      if (!itemEl) return;
      var id = parseInt(itemEl.dataset.id);
      var originalText = textEl.textContent || textEl.innerText;

      // 创建编辑输入框
      var input = document.createElement('input');
      input.type = 'text';
      input.className = 'm-edit-input';
      input.value = originalText;
      textEl.textContent = '';
      textEl.appendChild(input);
      input.focus();
      input.select();

      var saved = false;

      // 保存编辑内容
      function saveEdit() {
        if (saved) return;
        saved = true;
        var newText = input.value.trim();
        if (newText && newText !== originalText) {
          try {
            chrome.runtime.sendMessage({ action: 'UPDATE_MEMO', id: id, text: newText }, function() {
              broadcastRefresh();
              loadData();
            });
          } catch(e) {}
        } else {
          loadData();
        }
      }

      // 取消编辑
      function cancelEdit() {
        if (saved) return;
        saved = true;
        loadData();
      }

      input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') { e.preventDefault(); saveEdit(); }
        if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
      });
      input.addEventListener('blur', function() { saveEdit(); });
    });
  }
}

/**
 * 弹窗 - 分类选择器：点击分类标签弹出浮层，选择后更改分类
 */
function bindPopupCategoryPicker(list) {
  var tags = list.querySelectorAll('.m-tag');
  for (var i = 0; i < tags.length; i++) {
    tags[i].addEventListener('click', function(e) {
      e.stopPropagation();
      var tagEl = this;
      // 如果已有选择器打开，先关闭
      var existing = list.querySelector('.category-picker');
      if (existing) { existing.remove(); return; }

      var itemEl = tagEl.closest('.memo-item');
      if (!itemEl) return;
      var id = parseInt(itemEl.dataset.id);

      // 创建分类选择器浮层
      var picker = document.createElement('div');
      picker.className = 'category-picker';
      var cats = [
        { key: 'work', label: '工作' },
        { key: 'life', label: '生活' },
        { key: 'learn', label: '学习' }
      ];
      for (var j = 0; j < cats.length; j++) {
        var opt = document.createElement('div');
        opt.className = 'category-picker-item';
        opt.innerHTML = '<span class="cp-dot ' + cats[j].key + '"></span>' + cats[j].label;
        opt.setAttribute('data-cat', cats[j].key);
        picker.appendChild(opt);
      }

      // 定位到标签附近
      itemEl.appendChild(picker);

      // 绑定选择事件
      var optEls = picker.querySelectorAll('.category-picker-item');
      for (var k = 0; k < optEls.length; k++) {
        optEls[k].addEventListener('click', function(e) {
          e.stopPropagation();
          var newCat = this.getAttribute('data-cat');
          picker.remove();
          try {
            chrome.runtime.sendMessage({ action: 'UPDATE_MEMO', id: id, category: newCat }, function() {
              broadcastRefresh();
              loadData();
            });
          } catch(ex) {}
        });
      }

      // 点击其他区域关闭选择器
      function closePicker(ev) {
        if (!picker.contains(ev.target) && ev.target !== tagEl) {
          picker.remove();
          document.removeEventListener('click', closePicker, true);
        }
      }
      // 延迟绑定，避免当前 click 事件立即触发
      setTimeout(function() {
        document.addEventListener('click', closePicker, true);
      }, 10);
    });
  }
}

/**
 * 弹窗 - 拖拽排序：列表内拖拽重排，完成后保存新顺序
 */
function bindPopupDragSort(list, memos) {
  var items = list.querySelectorAll('.memo-item[draggable="true"]');
  var dragItem = null;

  for (var i = 0; i < items.length; i++) {
    items[i].addEventListener('dragstart', function(e) {
      dragItem = this;
      this.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', this.dataset.id);
    });

    items[i].addEventListener('dragend', function() {
      this.classList.remove('dragging');
      // 清除所有 drag-over 样式
      var overs = list.querySelectorAll('.drag-over');
      for (var j = 0; j < overs.length; j++) overs[j].classList.remove('drag-over');
      dragItem = null;
    });

    items[i].addEventListener('dragover', function(e) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      // 只在列表内拖拽时显示指示线
      if (dragItem && dragItem !== this) {
        var overs = list.querySelectorAll('.drag-over');
        for (var j = 0; j < overs.length; j++) overs[j].classList.remove('drag-over');
        this.classList.add('drag-over');
      }
    });

    items[i].addEventListener('dragleave', function() {
      this.classList.remove('drag-over');
    });

    items[i].addEventListener('drop', function(e) {
      e.preventDefault();
      this.classList.remove('drag-over');
      if (!dragItem || dragItem === this) return;

      // 获取当前列表中所有项的 id 顺序
      var allItems = list.querySelectorAll('.memo-item[draggable="true"]');
      var orderedIds = [];
      for (var j = 0; j < allItems.length; j++) {
        orderedIds.push(parseInt(allItems[j].dataset.id));
      }

      // 计算拖拽后的新顺序
      var dragId = parseInt(dragItem.dataset.id);
      var dropId = parseInt(this.dataset.id);
      var dragIdx = orderedIds.indexOf(dragId);
      var dropIdx = orderedIds.indexOf(dropId);
      if (dragIdx === -1 || dropIdx === -1) return;

      orderedIds.splice(dragIdx, 1);
      var newDropIdx = orderedIds.indexOf(dropId);
      orderedIds.splice(newDropIdx, 0, dragId);

      // 发送排序请求
      try {
        chrome.runtime.sendMessage({ action: 'REORDER_MEMOS', orderedIds: orderedIds }, function() {
          loadData();
        });
      } catch(ex) {}
    });
  }
}

function escapeHtml(text) {
  if (!text) return '';
  var d = document.createElement('div');
  d.textContent = text;
  return d.innerHTML;
}
