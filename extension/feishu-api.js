// ============================================================
// FeishuAPI — 飞书 Bitable API 封装模块
// 职责：Token 管理、CRUD、搜索、批量操作、连接测试
// 依赖：无（纯 fetch 调用）
// ============================================================

const FeishuAPI = {

  // --- 配置（运行时从 chrome.storage 加载） ---
  // appToken 和 tableId 由用户自行创建飞书多维表格后填写
  config: {
    appId: '',
    appSecret: '',
    appToken: '',                                 // 多维表格的 app_token（自行创建多维表格后填写）
    tableId: '',                                  // 数据表的 table_id（自行创建多维表格后填写）
    baseUrl: 'https://open.feishu.cn/open-apis'
  },

  // --- Token 缓存 ---
  _token: null,
  _tokenExpire: 0,    // 毫秒时间戳

  // --- 是否已初始化 ---
  _initialized: false,

  // ============================================================
  // 初始化：从 chrome.storage 读取飞书配置
  // ============================================================
  async init() {
    if (this._initialized) return;
    const data = await chrome.storage.local.get('feishu_config');
    const cfg = data.feishu_config;
    if (cfg) {
      this.config.appId = cfg.appId || '';
      this.config.appSecret = cfg.appSecret || '';
      this.config.appToken = cfg.appToken || this.config.appToken;
      this.config.tableId = cfg.tableId || this.config.tableId;
    }
    this._initialized = true;
    console.log('[FeishuAPI] Initialized, appId:', this.config.appId ? '✓' : '✗',
      'appToken:', this.config.appToken ? '✓' : '✗');
  },

  // 重新加载配置（用户修改配置后调用）
  async reloadConfig() {
    this._initialized = false;
    this._token = null;
    this._tokenExpire = 0;
    await this.init();
  },

  // 检查配置是否完整（async：确保 init 已执行，避免 SW 重启后配置丢失）
  async isConfigured() {
    await this.init();
    return !!(this.config.appId && this.config.appSecret && this.config.appToken && this.config.tableId);
  },

  // ============================================================
  // 统一请求封装：15s 超时 + 网络/限流错误自动重试 2 次（退避 1s/3s）
  // ============================================================
  async _request(url, options = {}, retries = 2) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) {
        // 指数退避：第 1 次重试等 1s，第 2 次等 3s
        const delay = attempt === 1 ? 1000 : 3000;
        console.log(`[FeishuAPI] Retry #${attempt} after ${delay}ms:`, url);
        await new Promise(r => setTimeout(r, delay));
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
        clearTimeout(timer);
        // HTTP 层限流/服务端错误 → 重试
        if (res.status === 429 || res.status >= 500) {
          lastErr = new Error(`HTTP ${res.status}`);
          continue;
        }
        return res;
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
        // 仅网络错误 / 超时重试；其他错误直接抛
        if (e.name === 'AbortError' || e.name === 'TypeError') continue;
        throw e;
      }
    }
    throw lastErr || new Error('请求失败（多次重试后仍失败）');
  },

  // ============================================================
  // Token 获取（带缓存，提前 5 分钟刷新）
  // ============================================================
  async getToken() {
    await this.init();

    // 缓存有效则直接返回
    if (this._token && Date.now() < this._tokenExpire) {
      return this._token;
    }

    if (!this.config.appId || !this.config.appSecret) {
      throw new Error('飞书配置不完整：缺少 App ID 或 App Secret，请在设置页填写');
    }

    const url = `${this.config.baseUrl}/auth/v3/tenant_access_token/internal`;
    const res = await this._request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: this.config.appId,
        app_secret: this.config.appSecret
      })
    });

    const data = await res.json();

    if (data.code !== 0) {
      let hint = '';
      if (data.code === 10003) hint = '（App ID 或 App Secret 不正确，请检查）';
      else if (data.code === 10014 || data.code === 10015) hint = '（应用不存在或已被停用）';
      throw new Error(`获取 Token 失败: ${data.msg || '未知错误'} (code: ${data.code})${hint}`);
    }

    this._token = data.tenant_access_token;
    // expire 单位秒，提前 300 秒（5分钟）刷新
    this._tokenExpire = Date.now() + (data.expire - 300) * 1000;

    console.log('[FeishuAPI] Token refreshed, expires in', data.expire - 300, 'seconds');
    return this._token;
  },

  // ============================================================
  // 内部：构建请求 headers
  // ============================================================
  async _headers() {
    const token = await this.getToken();
    return {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8'
    };
  },

  // 内部：构建记录 API 的基础 URL
  _recordsUrl() {
    return `${this.config.baseUrl}/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/records`;
  },

  // 内部：解析 API 错误，提供更友好的提示
  _parseError(prefix, data) {
    const code = data.code;
    const msg = data.msg || '未知错误';
    let hint = '';
    // 权限相关
    if (code === 1254003 || code === 1254004 || code === 91403) hint = '（应用无权访问此多维表格，请打开飞书表格 → 分享 → 添加你的应用为协作者 → 权限选"可编辑"）';
    else if (code === 99991672 || code === 99991679) hint = '（应用缺少 bitable:app 权限，请在飞书开放平台开通）';
    else if (code === 1254045) hint = '（字段名不匹配，请检查多维表格字段是否与代码一致）';
    else if (code === 1254015) hint = '（字段值类型不匹配，请检查数据格式）';
    else if (code === 1254060) hint = '（文本字段格式错误）';
    else if (code === 1254061) hint = '（数字字段格式错误）';
    else if (code === 1254062) hint = '（单选字段格式错误）';
    else if (code === 1254063) hint = '（多选字段格式错误）';
    else if (code === 1254064) hint = '（日期字段格式错误，需要毫秒时间戳）';
    else if (code === 1254065) hint = '（复选框字段格式错误）';
    else if (code === 1254068) hint = '（超链接字段格式错误）';
    // 表格不存在
    else if (code === 1254001 || code === 1254002) hint = '（多维表格或数据表不存在，请检查 App Token 和 Table ID）';
    return new Error(`${prefix}: ${msg} (code: ${code})${hint}`);
  },

  // ============================================================
  // 新增记录
  // ============================================================
  async createRecord(fields) {
    const headers = await this._headers();
    const res = await this._request(this._recordsUrl(), {
      method: 'POST',
      headers,
      body: JSON.stringify({ fields })
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('新增记录失败', data);
    }
    return data.data.record;
  },

  // ============================================================
  // 查询记录（分页）
  // ============================================================
  async listRecords(pageSize = 100, pageToken = null, filterFields = null) {
    const headers = await this._headers();
    const params = new URLSearchParams({ page_size: pageSize });
    if (pageToken) params.set('page_token', pageToken);
    if (filterFields) params.set('filter', filterFields);

    const res = await this._request(`${this._recordsUrl()}?${params}`, { headers });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('查询记录失败', data);
    }
    return data.data;
  },

  // ============================================================
  // 搜索记录（支持条件筛选 + 排序）
  // ============================================================
  async searchRecords(options = {}) {
    const headers = await this._headers();
    const body = {
      page_size: options.pageSize || 100
    };

    // 筛选条件
    if (options.filter) {
      body.filter = options.filter;
    }

    // 排序
    if (options.sort) {
      body.sort = options.sort;
    }

    // 分页 token
    if (options.pageToken) {
      body.page_token = options.pageToken;
    }

    const res = await this._request(`${this._recordsUrl()}/search`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw new Error(`搜索记录失败: ${data.msg} (code: ${data.code})`);
    }
    return data.data;
  },

  // ============================================================
  // 按 memo_id 搜索单条记录（获取飞书 record_id）
  // ============================================================
  async findByMemoId(memoId) {
    const result = await this.searchRecords({
      filter: {
        conjunction: 'and',
        conditions: [
          {
            field_name: 'memo_id',
            operator: 'is',
            value: [String(memoId)]
          }
        ]
      },
      pageSize: 1
    });

    if (result.items && result.items.length > 0) {
      return result.items[0];
    }
    return null;
  },

  // ============================================================
  // 更新记录
  // ============================================================
  async updateRecord(recordId, fields) {
    const headers = await this._headers();
    const res = await this._request(`${this._recordsUrl()}/${recordId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ fields })
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('更新记录失败', data);
    }
    return data.data.record;
  },

  // ============================================================
  // 删除记录（软删除：标记 deleted=true）
  // ============================================================
  async softDelete(recordId) {
    return await this.updateRecord(recordId, { '已删除': true });
  },

  // 硬删除（真正删除记录，谨慎使用）
  async hardDelete(recordId) {
    const headers = await this._headers();
    const res = await this._request(`${this._recordsUrl()}/${recordId}`, {
      method: 'DELETE',
      headers
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw new Error(`删除记录失败: ${data.msg} (code: ${data.code})`);
    }
    return true;
  },

  // ============================================================
  // 批量新增记录
  // ============================================================
  async batchCreate(records) {
    const headers = await this._headers();
    const res = await this._request(`${this._recordsUrl()}/batch_create`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ records: records.map(r => ({ fields: r })) })
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('批量新增失败', data);
    }
    return data.data.records;
  },

  // ============================================================
  // 批量更新记录
  // ============================================================
  async batchUpdate(records) {
    const headers = await this._headers();
    const res = await this._request(`${this._recordsUrl()}/batch_update`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        records: records.map(r => ({ record_id: r.record_id, fields: r.fields }))
      })
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('批量更新失败', data);
    }
    return data.data.records;
  },

  // ============================================================
  // 全量拉取所有记录
  // includeDeleted=true 时包含已删除记录（供同步删除使用）
  // ============================================================
  async fetchAll(pageSize = 100, includeDeleted = false) {
    const allRecords = [];
    let pageToken = null;

    do {
      const result = await this.listRecords(pageSize, pageToken);
      if (result.items) {
        allRecords.push(...result.items);
      }
      pageToken = result.has_more ? result.page_token : null;
    } while (pageToken && allRecords.length < 20000);

    // 默认过滤掉已删除的记录；同步删除时需要 includeDeleted=true
    const filtered = includeDeleted ? allRecords : allRecords.filter(r => !r.fields?.['已删除']);

    console.log('[FeishuAPI] Fetched all', filtered.length, 'records (total raw:', allRecords.length, ')');
    return filtered;
  },

  // ============================================================
  // 测试连接（获取 Token + 查询第一页记录）
  // ============================================================
  async testConnection() {
    try {
      await this.getToken();

      if (!this.config.appToken || !this.config.tableId) {
        return { success: false, error: '缺少 App Token 或 Table ID' };
      }

      // 尝试查询一条记录
      const data = await this.listRecords(1);
      return {
        success: true,
        message: `连接成功，当前表有 ${data.total || '未知'} 条记录`
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // ============================================================
  // 工具：时间戳 → 飞书日期字符串 "YYYY-MM-DD HH:mm:ss"
  // ============================================================
  _fmtDate(ts) {
    if (!ts) return null;
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  },

  // ============================================================
  // 工具：本地 memo 对象 → 飞书 fields 对象
  // ============================================================
  memoToFields(memo) {
    const now = Date.now();
    const fields = {
      'memo_id': String(memo.id),
      '内容': memo.text || '',
      '分类': { work: '工作', life: '生活', learn: '学习' }[memo.category] || '工作',
      '状态': memo.completed ? '已完成' : '待办',
      '来源': '扩展',
      '复习序号': memo.fibIndex || 0,
      '已归档': memo.archived || false,
      '已删除': false,
      '版本号': (memo.version || 0) + 1,
      '创建时间': memo.created || now,
      '更新时间': now,
      '排序号': memo.sortOrder || 0
    };

    if (memo.url) {
      fields['来源URL'] = memo.url;
    }
    if (memo.remind) {
      fields['提醒时间'] = memo.remind;
    }
    if (memo.lastOpened) {
      fields['最后查看'] = memo.lastOpened;
    }

    return fields;
  },

  // ============================================================
  // 工具：飞书 record 对象 → 本地 memo 对象
  // ============================================================
  recordToMemo(record) {
    const f = record.fields || {};
    const categoryMap = { '工作': 'work', '生活': 'life', '学习': 'learn' };

    // select 字段返回数组，取第一个元素
    const selectVal = v => Array.isArray(v) ? v[0] : v;
    // URL text 字段可能返回字符串、对象或数组
    const urlVal = v => {
      if (!v) return null;
      if (typeof v === 'string') return v;
      if (Array.isArray(v)) v = v[0];
      return v?.link || v?.text || null;
    };

    const memo = {
      id: parseInt(f['memo_id']) || Date.now(),
      text: typeof f['内容'] === 'string' ? f['内容'] : (f['内容']?.[0]?.text || ''),
      category: categoryMap[selectVal(f['分类'])] || 'work',
      completed: selectVal(f['状态']) === '已完成',
      url: urlVal(f['来源URL']),
      remind: f['提醒时间'] || null,
      created: f['创建时间'] || Date.now(),
      lastOpened: f['最后查看'] || null,
      fibIndex: f['复习序号'] || 0,
      archived: f['已归档'] || false,
      deleted: f['已删除'] || false,
      version: f['版本号'] || 0,
      sortOrder: f['排序号'] || 0,
      _feishuRecordId: record.record_id  // 飞书记录 ID
    };

    return memo;
  },

  // ============================================================
  // 排序：按显示顺序排列 memos（第一条在前）
  // 组 0：新记录（sortOrder<0，越小越新越前）
  // 组 1：拖拽自定义顺序（sortOrder=1..N，升序）
  // 组 2：旧记录（sortOrder=0，按 created 倒序）
  // ============================================================
  sortMemos(memos) {
    const rank = m => {
      const so = m.sortOrder || 0;
      if (so < 0) return { g: 0, k: so };
      if (so > 0) return { g: 1, k: so };
      return { g: 2, k: -(m.created || 0) };
    };
    return (memos || []).slice().sort((a, b) => {
      const ra = rank(a), rb = rank(b);
      if (ra.g !== rb.g) return ra.g - rb.g;
      return ra.k - rb.k;
    });
  },

  // ============================================================
  // 字段管理：确保"排序号"数字字段存在（不存在则自动创建）
  // ============================================================
  async listFields() {
    const headers = await this._headers();
    const res = await this._request(`${this.config.baseUrl}/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/fields`, { headers });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('查询字段失败', data);
    }
    return data.data.items || [];
  },

  async createField(field) {
    const headers = await this._headers();
    const res = await this._request(`${this.config.baseUrl}/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/fields`, {
      method: 'POST',
      headers,
      body: JSON.stringify(field)
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('创建字段失败', data);
    }
    return data.data.field;
  },

  async deleteField(fieldId) {
    const headers = await this._headers();
    const res = await this._request(`${this.config.baseUrl}/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/fields/${fieldId}`, {
      method: 'DELETE',
      headers
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw this._parseError('删除字段失败', data);
    }
    return data.data.field;
  },

  async ensureSortField() {
    try {
      const fields = await this.listFields();
      const sortField = fields.find(f => f.field_name === '排序号');
      if (sortField) {
        if (sortField.type !== 2) {
          // 字段类型错误（旧版曾用 type=3 建成了单选）→ 自动删除后重建为数字字段
          await this.deleteField(sortField.field_id);
          await this.createField({ field_name: '排序号', type: 2 }); // type 2 = 数字
          console.log('[FeishuAPI] 已自动修复"排序号"字段（删除单选字段并重建为数字字段）');
          return { created: true };
        }
        return { created: false };
      }
      await this.createField({ field_name: '排序号', type: 2 }); // type 2 = 数字
      console.log('[FeishuAPI] 已自动创建"排序号"字段');
      return { created: true };
    } catch (e) {
      // 字段创建失败（如应用权限不足）不阻塞主流程，排序号同步会失败并提示
      console.log('[FeishuAPI] ensureSortField failed:', e.message);
      return { created: false, error: e.message };
    }
  }
};

// 导出供 Service Worker 使用
if (typeof self !== 'undefined') {
  self.FeishuAPI = FeishuAPI;
}
