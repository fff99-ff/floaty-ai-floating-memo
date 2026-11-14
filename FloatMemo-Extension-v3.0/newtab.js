// ===== 先绑定事件（确保不受 chrome.runtime 影响）=====
(function() {
  var engineName = 'Google';
  var engineUrl = 'https://www.google.com/search?q=';
  var engineClass = 'google';
  try {
    if (navigator.userAgent.indexOf('Edg/') >= 0) {
      engineName = 'Bing';
      engineUrl = 'https://www.bing.com/search?q=';
      engineClass = 'bing';
    }
  } catch(e) {}
  document.getElementById('engine-name').textContent = engineName;
  document.getElementById('engine-badge').classList.add(engineClass);

  function doSearch() {
    var input = document.getElementById('search-input');
    var q = (input.value || '').trim();
    if (!q) return;
    if (q.startsWith('http')) window.location.href = q;
    else window.location.href = engineUrl + encodeURIComponent(q);
  }
  document.getElementById('search-input').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') doSearch();
  });
  document.getElementById('search-btn').addEventListener('click', doSearch);

  function updateClock() {
    var now = new Date();
    var h = String(now.getHours()).padStart(2, '0');
    var m = String(now.getMinutes()).padStart(2, '0');
    document.getElementById('clock').textContent = h + ':' + m;
    var wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    document.getElementById('date').textContent = now.getFullYear() + '年' + (now.getMonth()+1) + '月' + now.getDate() + '日 ' + wd[now.getDay()];
    var hour = now.getHours();
    var greet = hour < 12 ? '早上好' : (hour < 18 ? '下午好' : '晚上好');
    var msgs = ['准备好今天的工作了吗？', '别忘了今天的重要待办哦', '记得抽时间学习收藏的内容', '今天的目标完成了吗？'];
    document.getElementById('greeting').innerHTML = greet + '，<span>' + msgs[now.getDate() % msgs.length] + '</span>';
  }
  updateClock();
  setInterval(updateClock, 1000);

  try {
    loadData();
  } catch(e) {
    console.log('[FloatMemo] Initial load failed:', e);
  }

  document.getElementById('quick-btn').addEventListener('click', addMemo);
  document.getElementById('quick-input').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') addMemo();
  });

  // ===== 分栏添加备忘按钮 =====
  bindCardAddBtn('work');
  bindCardAddBtn('life');
  bindCardAddBtn('learn');
})();

function loadData() {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    chrome.runtime.sendMessage({ action: 'GET_MEMOS' }, function(response) {
      if (chrome.runtime.lastError) return;
      if (response && response.memos) {
        try {
          renderCategory('work', response.memos);
          renderCategory('life', response.memos);
          renderCategory('learn', response.memos);
        } catch(e) { console.log('[FloatMemo] Render error:', e); }
      }
    });
  } catch(e) {
    console.log('[FloatMemo] loadData exception:', e);
  }
}

function addMemo() {
  var input = document.getElementById('quick-input');
  var text = (input.value || '').trim();
  if (!text) return;
  input.value = '';

  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    chrome.runtime.sendMessage({ action: 'SAVE_MEMO', text: text, url: null }, function() {
      if (chrome.runtime.lastError) return;
      try {
        chrome.tabs.query({}, function(tabs) {
          if (tabs) {
            tabs.forEach(function(tab) {
              try { chrome.tabs.sendMessage(tab.id, { action: 'REFRESH_MEMOS' }); } catch(e) {}
            });
          }
        });
      } catch(e) {}
      loadData();
    });
  } catch(e) {}
}

/**
 * 分栏添加备忘：点击某栏"+"按钮，在该栏顶部展开内联输入行
 */
function bindCardAddBtn(category) {
  var btn = document.getElementById(category + '-add-btn');
  if (!btn) return;
  btn.addEventListener('click', function(e) {
    e.stopPropagation();
    toggleInlineAdd(category);
  });
}

function toggleInlineAdd(category) {
  var container = document.getElementById(category + '-items');
  if (!container) return;

  // 已展开则收起
  var existing = document.getElementById('inline-add-' + category);
  if (existing) { existing.remove(); return; }

  // 同一时间只保留一个输入行
  var others = document.querySelectorAll('.inline-add-row');
  for (var i = 0; i < others.length; i++) others[i].remove();

  var row = document.createElement('div');
  row.className = 'inline-add-row';
  row.id = 'inline-add-' + category;
  row.innerHTML = '<input type="text" class="inline-add-input ' + category + '" placeholder="输入内容，Enter 保存，Esc 取消">';
  container.insertBefore(row, container.firstChild);

  var input = row.querySelector('input');
  input.focus();

  input.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      var text = (input.value || '').trim();
      if (!text) return;
      row.remove();
      addMemoToCategory(category, text);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      row.remove();
    }
  });

  // 失焦时若为空则自动收起
  input.addEventListener('blur', function() {
    setTimeout(function() {
      var cur = document.getElementById('inline-add-' + category);
      if (cur && (cur.querySelector('input').value || '').trim() === '') cur.remove();
    }, 150);
  });
}

/**
 * 按指定分类保存备忘（学习栏输入网址时自动识别为链接收藏）
 */
function addMemoToCategory(category, text) {
  var url = null;
  if (category === 'learn' && /^https?:\/\/\S+$/i.test(text)) {
    url = text;
  }
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
    chrome.runtime.sendMessage({ action: 'SAVE_MEMO', text: text, url: url, category: category }, function() {
      if (chrome.runtime.lastError) return;
      broadcastNewtabRefresh();
      loadData();
    });
  } catch(e) {}
}

try {
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function(request) {
      if (request.action === 'REFRESH_MEMOS') loadData();
    });
  }
} catch(e) {}

/**
 * 通用分类渲染函数
 * @param {string} category - 分类标识：work / life / learn
 * @param {Array} memos - 所有备忘数据
 */
function renderCategory(category, memos) {
  var containerMap = { work: 'work-items', life: 'life-items', learn: 'learn-items' };
  var emptyMsgMap = { work: '暂无工作待办', life: '暂无生活待办', learn: '暂无学习收藏' };
  var catLabels = { work: '工作', life: '生活', learn: '学习' };

  var container = document.getElementById(containerMap[category]);
  if (!container) return;

  // 绑定跨栏拖拽投放区（空栏同样可接收）
  bindCardDropZone(container, category);

  // 筛选该分类下未归档的备忘（全部显示，不截断；过滤空内容记录）
  var items = [];
  for (var i = 0; i < memos.length; i++) {
    var m = memos[i];
    var hasText = m.text && m.text.trim();
    if (m.category === category && !m.archived && (hasText || m.url)) {
      items.push(m);
    }
  }

  // 已完成置底：未完成在前，已完成在后，各自保持原有顺序
  items.sort(function(a, b) {
    if (a.completed === b.completed) return 0;
    return a.completed ? 1 : -1;
  });

  if (items.length === 0) {
    container.innerHTML = '<div style="color:#94a3b8;font-size:13px;padding:12px 0;">' + emptyMsgMap[category] + '</div>';
    return;
  }

  var html = '';
  for (var i = 0; i < items.length; i++) {
    var m = items[i];
    var doneClass = m.completed ? 'done' : '';
    var itemDone = m.completed ? 'completed' : '';

    // 学习分类：如果有 URL 则标题可点击跳转
    var titleContent = escapeHtml(m.text);
    if (category === 'learn' && m.url) {
      titleContent = '<a class="learn-link" href="' + escapeHtml(m.url) + '" target="_blank">' + titleContent + '</a>';
    }

    html += '<div class="focus-item ' + category + ' ' + itemDone + '" data-id="' + m.id + '" draggable="true">' +
      '<div class="focus-check ' + doneClass + '" data-check-id="' + m.id + '"></div>' +
      '<div class="focus-item-body"><div class="focus-item-title">' + titleContent + '</div></div>' +
      '<span class="focus-item-tag ' + category + '" data-tag-id="' + m.id + '">' + catLabels[category] + '</span>' +
      '<button class="focus-del-btn" data-del-id="' + m.id + '" title="删除">&times;</button></div>';
  }
  container.innerHTML = html;

  // 绑定打勾完成事件
  var checks = container.querySelectorAll('.focus-check');
  for (var i = 0; i < checks.length; i++) {
    checks[i].addEventListener('click', function(e) {
      e.stopPropagation();
      var id = parseInt(this.dataset.checkId);
      try {
        chrome.runtime.sendMessage({ action: 'TOGGLE_COMPLETE', id: id }, function(res) {
          if (res && res.success) {
            broadcastNewtabRefresh();
            loadData();
          }
        });
      } catch(e) {}
    });
  }

  // 绑定内联编辑事件：双击标题进入编辑模式
  bindNewtabInlineEdit(container, memos);

  // 绑定分类更改事件：点击分类标签弹出选择器
  bindNewtabCategoryPicker(container, memos);

  // 绑定拖拽排序事件
  bindNewtabDragSort(container, category, memos);

  // 绑定删除按钮事件
  var delBtns = container.querySelectorAll('.focus-del-btn');
  for (var i = 0; i < delBtns.length; i++) {
    delBtns[i].addEventListener('click', function(e) {
      e.stopPropagation();
      var id = parseInt(this.dataset.delId);
      if (!window.confirm('确定删除这条备忘吗？')) return;
      try {
        chrome.runtime.sendMessage({ action: 'DELETE_MEMO', id: id }, function(res) {
          if (res && res.success) {
            broadcastNewtabRefresh();
            loadData();
          }
        });
      } catch(e) {}
    });
  }
}

/**
 * 通知其他标签页刷新
 */
function broadcastNewtabRefresh() {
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

/**
 * 新标签页 - 内联编辑：双击标题进入编辑，Enter/blur 保存，Escape 取消
 */
function bindNewtabInlineEdit(container, memos) {
  var titles = container.querySelectorAll('.focus-item-title');
  for (var i = 0; i < titles.length; i++) {
    titles[i].addEventListener('dblclick', function(e) {
      e.stopPropagation();
      var titleEl = this;
      // 如果已经在编辑中，不重复触发
      if (titleEl.querySelector('.focus-edit-input')) return;

      var itemEl = titleEl.closest('.focus-item');
      if (!itemEl) return;
      var id = parseInt(itemEl.dataset.id);
      // 查找备忘原始文本（学习分类可能有链接，需要提取纯文本）
      var originalText = titleEl.textContent || titleEl.innerText;

      // 创建编辑输入框
      var input = document.createElement('input');
      input.type = 'text';
      input.className = 'focus-edit-input';
      input.value = originalText;
      titleEl.textContent = '';
      titleEl.appendChild(input);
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
              broadcastNewtabRefresh();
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
 * 新标签页 - 分类选择器：点击分类标签弹出浮层，选择后更改分类
 */
function bindNewtabCategoryPicker(container, memos) {
  var tags = container.querySelectorAll('.focus-item-tag');
  for (var i = 0; i < tags.length; i++) {
    tags[i].addEventListener('click', function(e) {
      e.stopPropagation();
      var tagEl = this;
      // 如果已有选择器打开，先关闭
      var existing = container.querySelector('.category-picker');
      if (existing) { existing.remove(); return; }

      var itemEl = tagEl.closest('.focus-item');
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
      itemEl.style.position = 'relative';
      picker.style.top = '-8px';
      picker.style.right = '0';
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
              broadcastNewtabRefresh();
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

// 跨栏拖拽共享状态（记录拖拽中的元素与来源分类）
var NT_DRAG = { item: null, from: null };

/**
 * 新标签页 - 拖拽：同栏拖拽重排，跨栏拖拽改分类
 */
function bindNewtabDragSort(container, category, memos) {
  var items = container.querySelectorAll('.focus-item[draggable="true"]');

  for (var i = 0; i < items.length; i++) {
    items[i].addEventListener('dragstart', function(e) {
      NT_DRAG.item = this;
      NT_DRAG.from = category;
      this.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      // 设置拖拽数据（必须设置，否则部分浏览器不允许拖拽）
      e.dataTransfer.setData('text/plain', this.dataset.id);
    });

    items[i].addEventListener('dragend', function() {
      this.classList.remove('dragging');
      // 清除所有 drag-over 样式
      var overs = container.querySelectorAll('.drag-over');
      for (var j = 0; j < overs.length; j++) overs[j].classList.remove('drag-over');
      clearDragTarget();
      NT_DRAG.item = null;
      NT_DRAG.from = null;
    });

    items[i].addEventListener('dragover', function(e) {
      // 必须先 preventDefault，否则鼠标下的条目不是有效投放目标，跨栏拖动无反馈
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      // 跨栏拖拽由卡片统一处理，这里只显示同栏插入位置
      if (NT_DRAG.from !== category) return;
      if (NT_DRAG.item && NT_DRAG.item !== this) {
        // 清除其他元素的 drag-over
        var overs = container.querySelectorAll('.drag-over');
        for (var j = 0; j < overs.length; j++) overs[j].classList.remove('drag-over');
        this.classList.add('drag-over');
      }
    });

    items[i].addEventListener('dragleave', function() {
      this.classList.remove('drag-over');
    });

    items[i].addEventListener('drop', function(e) {
      e.preventDefault();
      // 跨栏拖拽交给卡片处理（不阻止冒泡）
      if (NT_DRAG.from !== category) return;
      this.classList.remove('drag-over');
      if (!NT_DRAG.item || NT_DRAG.item === this) return;
      reorderInColumn(container, NT_DRAG.item, this);
    });
  }

  // 容器级投放区：由 bindCardDropZone 统一绑定（空栏也能接收）
}

/**
 * 投放区：以整张卡片为范围（覆盖标题、内边距与空栏），跨栏即改分类
 */
function bindCardDropZone(container, category) {
  var zone = container.closest('.card') || container;
  if (zone.dataset.dragBound === '1') return;
  zone.dataset.dragBound = '1';

  zone.addEventListener('dragover', function(e) {
    if (!NT_DRAG.item || NT_DRAG.from === category) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    zone.classList.add('drag-target');
  });

  zone.addEventListener('dragleave', function(e) {
    // 仅在真正离开卡片时移除高亮，避免子元素间移动导致闪烁
    if (e.relatedTarget && zone.contains(e.relatedTarget)) return;
    zone.classList.remove('drag-target');
  });

  zone.addEventListener('drop', function(e) {
    if (!NT_DRAG.item || NT_DRAG.from === category) return;
    e.preventDefault();
    zone.classList.remove('drag-target');
    var id = parseInt(NT_DRAG.item.dataset.id);
    NT_DRAG.item = null;
    NT_DRAG.from = null;
    if (!id) return;
    changeMemoCategory(id, category);
  });
}

/**
 * 栏内拖拽排序：计算新顺序并保存
 */
function reorderInColumn(container, dragItem, targetItem) {
  var allItems = container.querySelectorAll('.focus-item[draggable="true"]');
  var orderedIds = [];
  for (var j = 0; j < allItems.length; j++) {
    orderedIds.push(parseInt(allItems[j].dataset.id));
  }

  var dragId = parseInt(dragItem.dataset.id);
  var dropId = parseInt(targetItem.dataset.id);
  var dragIdx = orderedIds.indexOf(dragId);
  var dropIdx = orderedIds.indexOf(dropId);
  if (dragIdx === -1 || dropIdx === -1) return;

  orderedIds.splice(dragIdx, 1);
  var newDropIdx = orderedIds.indexOf(dropId);
  orderedIds.splice(newDropIdx, 0, dragId);

  try {
    chrome.runtime.sendMessage({ action: 'REORDER_MEMOS', orderedIds: orderedIds }, function() {
      loadData();
    });
  } catch(ex) {}
}

/**
 * 跨栏拖拽：更改备忘录分类
 */
function changeMemoCategory(id, category) {
  try {
    chrome.runtime.sendMessage({ action: 'UPDATE_MEMO', id: id, category: category }, function(res) {
      if (chrome.runtime.lastError) return;
      if (res && res.success === false) return;
      broadcastNewtabRefresh();
      loadData();
    });
  } catch(e) {}
}

/**
 * 清除所有栏的目标高亮
 */
function clearDragTarget() {
  var cards = document.querySelectorAll('.card.drag-target');
  for (var i = 0; i < cards.length; i++) cards[i].classList.remove('drag-target');
}

function escapeHtml(text) {
  if (!text) return '';
  var d = document.createElement('div');
  d.textContent = text;
  return d.innerHTML;
}
