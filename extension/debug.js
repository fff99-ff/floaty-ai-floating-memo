const BASE_URL = 'https://open.feishu.cn/open-apis';
const DEFAULT_APP_TOKEN = '';
const DEFAULT_TABLE_ID = '';

let config = {};

function log(msg, level = 'info') {
  const logEl = document.getElementById('log');
  const time = new Date().toLocaleTimeString();
  const div = document.createElement('div');
  div.className = 'result-line ' + level;
  div.textContent = `[${time}] ${msg}`;
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

function clearLog() {
  document.getElementById('log').innerHTML = '';
}

function setBadge(id, status, text) {
  const badge = document.getElementById('badge-' + id);
  badge.className = 'badge ' + status;
  badge.textContent = text;
}

function setResult(id, text) {
  const el = document.getElementById('result-' + id);
  if (typeof text === 'function') {
    el.textContent = text(el.textContent);
  } else {
    el.textContent = text;
  }
}

async function step0_config() {
  log('Step 0: 读取飞书配置...');
  setBadge(0, 'wait', '检测中');

  const data = await chrome.storage.local.get('feishu_config');
  const cfg = data.feishu_config || {};

  config = {
    appId: cfg.appId || '',
    appSecret: cfg.appSecret || '',
    appToken: cfg.appToken || DEFAULT_APP_TOKEN,
    tableId: cfg.tableId || DEFAULT_TABLE_ID
  };

  const display = document.getElementById('config-display');
  const fields = [
    { key: 'App ID', val: config.appId, required: true },
    { key: 'App Secret', val: config.appSecret ? config.appSecret.substring(0, 4) + '****' : '', required: true },
    { key: 'App Token (多维表格)', val: config.appToken, required: true },
    { key: 'Table ID (数据表)', val: config.tableId, required: true }
  ];

  let html = '';
  for (const f of fields) {
    const cls = f.val ? 'set' : 'empty';
    const display = f.val || '(空)';
    html += `<div class="config-row"><span class="config-key">${f.key}</span><span class="config-val ${cls}">${display}</span></div>`;
  }
  display.innerHTML = html;

  const missing = fields.filter(f => !f.val).map(f => f.key);
  if (missing.length > 0) {
    log(`配置缺失: ${missing.join(', ')}`, 'err');
    setBadge(0, 'err', '配置不完整');
    setResult(0, `缺少: ${missing.join(', ')}\n\n请先在飞书设置页面填写 App ID 和 App Secret`);
    return false;
  }

  log('配置完整，所有字段已填写', 'ok');
  setBadge(0, 'ok', '完整');
  return true;
}

async function step1_token() {
  log('Step 1: 获取 tenant_access_token...');
  setBadge(1, 'wait', '获取中');
  setResult(1, '正在请求 Token...');

  try {
    const res = await fetch(`${BASE_URL}/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: config.appId,
        app_secret: config.appSecret
      })
    });

    const data = await res.json();

    if (data.code !== 0) {
      let hint = '';
      if (data.code === 10003) hint = '\n\n原因: App ID 或 App Secret 不正确\n解决: 请到飞书开放平台 → 你的应用 → 凭证与基础信息 → 重新复制';
      else if (data.code === 10014 || data.code === 10015) hint = '\n\n原因: 应用不存在或已被停用\n解决: 请确认应用状态正常';
      log(`Token 获取失败: code=${data.code}, msg=${data.msg}`, 'err');
      setBadge(1, 'err', '失败');
      setResult(1, `失败 (code: ${data.code})\n${data.msg}${hint}\n\n完整响应:\n${JSON.stringify(data, null, 2)}`);
      return null;
    }

    log('Token 获取成功', 'ok');
    setBadge(1, 'ok', '成功');
    setResult(1, `成功！\nToken: ${data.tenant_access_token.substring(0, 20)}...\n有效期: ${data.expire} 秒`);
    return data.tenant_access_token;
  } catch (e) {
    log(`Token 请求异常: ${e.message}`, 'err');
    setBadge(1, 'err', '异常');
    setResult(1, `网络异常: ${e.message}\n\n可能原因:\n1. 网络无法访问 open.feishu.cn\n2. 浏览器扩展权限不足`);
    return null;
  }
}

async function step2_list(token) {
  log('Step 2: 查询表格记录...');
  setBadge(2, 'wait', '查询中');
  setResult(2, '正在查询...');

  const url = `${BASE_URL}/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records?page_size=5`;

  try {
    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    const data = await res.json();

    if (data.code !== 0) {
      let hint = '';
      if (data.code === 1254003 || data.code === 1254004) hint = '\n\n原因: 应用无权访问此表格\n解决: 打开飞书多维表格 → 右上角"..." → 添加协作者 → 搜索你的应用名 → 添加为"可编辑"';
      else if (data.code === 99991672 || data.code === 99991679) hint = '\n\n原因: 应用缺少 bitable:app 权限\n解决: 飞书开放平台 → 你的应用 → 权限管理 → 开通"多维表格 (bitable:app)"';
      else if (data.code === 1254001 || data.code === 1254002) hint = '\n\n原因: 多维表格或数据表不存在\n解决: 请检查 App Token 和 Table ID 是否正确';

      log(`查询失败: code=${data.code}`, 'err');
      setBadge(2, 'err', '失败');
      setResult(2, `失败 (code: ${data.code})\n${data.msg}${hint}\n\n完整响应:\n${JSON.stringify(data, null, 2)}`);
      return false;
    }

    const count = data.data.items ? data.data.items.length : 0;
    const total = data.data.total || '未知';
    log(`查询成功，当前页 ${count} 条，总计 ${total} 条`, 'ok');
    setBadge(2, 'ok', '成功');

    let preview = `成功！\n记录数: ${count} (总计: ${total})\n\n`;
    if (data.data.items && data.data.items.length > 0) {
      preview += '前几条记录:\n';
      data.data.items.slice(0, 3).forEach((item, i) => {
        const f = item.fields || {};
        preview += `\n--- 认识 ${i + 1} ---\n`;
        preview += `  record_id: ${item.record_id}\n`;
        preview += `  memo_id: ${JSON.stringify(f['memo_id'])}\n`;
        preview += `  内容: ${JSON.stringify(f['内容'])}\n`;
        preview += `  分类: ${JSON.stringify(f['分类'])}\n`;
      });
    } else {
      preview += '(表格为空，还没有任何记录)';
    }

    setResult(2, preview);
    return true;
  } catch (e) {
    log(`查询异常: ${e.message}`, 'err');
    setBadge(2, 'err', '异常');
    setResult(2, `网络异常: ${e.message}`);
    return false;
  }
}

async function step3_create(token) {
  log('Step 3: 创建测试记录...');
  setBadge(3, 'wait', '创建中');
  setResult(3, '正在创建测试记录...');

  const now = Date.now();

  const fields = {
    'memo_id': String(now),
    '内容': '【诊断测试】这是来自 debug.html 的测试记录，可删除',
    '分类': '工作',
    '状态': '待办',
    '来源': '扩展',
    '复习序号': 0,
    '已归档': false,
    '已删除': false,
    '版本号': 1,
    '创建时间': now,
    '更新时间': now
  };

  const url = `${BASE_URL}/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ fields })
    });

    const data = await res.json();

    if (data.code !== 0) {
      let hint = '';
      if (data.code === 1254045) hint = '\n\n原因: 字段名不匹配\n解决: 请检查多维表格中的字段名是否与代码一致（注意空格和大小写）';
      else if (data.code === 1254015) hint = '\n\n原因: 字段值类型不匹配\n解决: 检查日期格式（需毫秒时间戳）、选项值是否存在';
      else if (data.code === 1254064) hint = '\n\n原因: 日期字段格式错误\n解决: 日期字段需要毫秒时间戳（整数），不是字符串';
      else if (data.code === 1254068) hint = '\n\n原因: 超链接字段格式错误\n解决: URL 字段需要特定格式';
      else if (data.code === 91403) hint = '\n\n原因: 应用无权写入此表格\n解决: 需要在飞书多维表格中将应用添加为协作者并授予编辑权限';

      log(`创建失败: code=${data.code}`, 'err');
      setBadge(3, 'err', '失败');
      setResult(3, `失败 (code: ${data.code})\n${data.msg}${hint}\n\n发送的数据:\n${JSON.stringify(fields, null, 2)}\n\n完整响应:\n${JSON.stringify(data, null, 2)}`);
      return false;
    }

    log('测试记录创建成功', 'ok');
    setBadge(3, 'ok', '成功');
    setResult(3, `成功！\nrecord_id: ${data.data.record.record_id}\n\n请打开飞书多维表格查看是否出现了这条记录:\nhttps://my.feishu.cn/base/${config.appToken}`);
    return true;
  } catch (e) {
    log(`创建异常: ${e.message}`, 'err');
    setBadge(3, 'err', '异常');
    setResult(3, `网络异常: ${e.message}`);
    return false;
  }
}

async function step4_localData() {
  log('Step 4: 检查本地备忘数据...');
  setBadge(4, 'wait', '检查中');

  try {
    const localData = await chrome.storage.local.get('memos');
    const syncData = await chrome.storage.sync.get('memos');
    const memos = localData.memos || syncData.memos || [];

    let preview = `本地备忘数: ${memos.length} 条 (local: ${localData.memos?.length || 0}, sync: ${syncData.memos?.length || 0})\n\n`;

    if (memos.length > 0) {
      preview += '前 5 条:\n';
      memos.slice(0, 5).forEach((m, i) => {
        preview += `\n${i + 1}. [${m.category || '?'}] ${m.text || '(空)'}\n`;
        preview += `   id: ${m.id}, created: ${m.created}, url: ${m.url || '无'}\n`;
      });

      if (memos.length > 5) preview += `\n... 还有 ${memos.length - 5} 条`;
    } else {
      preview += '本地没有备忘数据！\n\n可能原因:\n1. 扩展刚安装，还没有添加过备忘\n2. 数据存储键名不匹配';
    }

    log(`本地备忘: ${memos.length} 条`, memos.length > 0 ? 'ok' : 'warn');
    setBadge(4, memos.length > 0 ? 'ok' : 'err', memos.length > 0 ? `${memos.length} 条` : '空');
    setResult(4, preview);
    return memos.length > 0;
  } catch (e) {
    log(`读取本地数据异常: ${e.message}`, 'err');
    setBadge(4, 'err', '异常');
    setResult(4, `异常: ${e.message}`);
    return false;
  }
}

async function runAll() {
  clearLog();
  const btn = document.getElementById('btn-run-all');
  btn.disabled = true;
  btn.textContent = '诊断中...';

  log('========== 开始诊断 ==========');

  const configOk = await step0_config();
  if (!configOk) {
    log('配置不完整，诊断终止。请先在设置页填写 App ID 和 App Secret', 'err');
    btn.disabled = false;
    btn.textContent = '一键诊断';
    return;
  }

  const token = await step1_token();
  if (!token) {
    log('Token 获取失败，诊断终止', 'err');
    btn.disabled = false;
    btn.textContent = '一键诊断';
    return;
  }

  const listOk = await step2_list(token);
  const createOk = await step3_create(token);
  await step4_localData();

  log('========== 诊断完成 ==========');
  if (listOk && createOk) {
    log('飞书 API 连接正常！如果扩展同步仍然失败，请重新加载扩展后重试。', 'ok');
  } else if (listOk && !createOk) {
    log('查询正常但创建失败，可能是字段格式问题或写入权限不足。请查看上方 Step 3 的详细错误。', 'warn');
  } else {
    log('飞书 API 连接失败，请根据上方错误提示修复后重试。', 'err');
  }

  btn.disabled = false;
  btn.textContent = '一键诊断';
}

async function testConnection() {
  setResult('action', '测试中...');
  chrome.runtime.sendMessage({ action: 'TEST_FEISHU_CONNECTION' }, (res) => {
    setResult('action', JSON.stringify(res, null, 2));
  });
}

async function firstFullPush() {
  if (!confirm('确认将本地所有备忘推送到飞书？')) return;
  setResult('action', '推送中...');
  chrome.runtime.sendMessage({ action: 'FIRST_FULL_SYNC' }, (res) => {
    setResult('action', JSON.stringify(res, null, 2));
  });
}

async function syncNow() {
  setResult('action', '同步中...');
  chrome.runtime.sendMessage({ action: 'SYNC_NOW' }, (res) => {
    setResult('action', JSON.stringify(res, null, 2));
  });
}

async function fullSyncTest() {
  setResult('action', '正在执行完整同步测试...\n');
  log('========== 完整同步测试 ==========');

  // 1. 检查同步队列
  const queueData = await chrome.storage.local.get('sync_queue');
  const queue = queueData.sync_queue || [];
  log(`当前同步队列: ${queue.length} 条`, queue.length > 0 ? 'warn' : 'info');
  setResult('action', `步骤 1: 同步队列有 ${queue.length} 条\n`);

  // 2. 通过 background 添加一条测试备忘
  log('步骤 2: 通过 background 添加测试备忘...');
  const addResult = await chrome.runtime.sendMessage({ action: 'SAVE_MEMO', text: '【同步测试】自动测试记录 ' + Date.now() });
  log(`添加结果: ${JSON.stringify(addResult).substring(0, 200)}`, 'info');

  // 3. 再次检查队列
  const queueData2 = await chrome.storage.local.get('sync_queue');
  const queue2 = queueData2.sync_queue || [];
  log(`添加后同步队列: ${queue2.length} 条`, queue2.length > 0 ? 'ok' : 'err');
  setResult('action', prev => prev + `步骤 2: 添加测试备忘后，队列有 ${queue2.length} 条\n`);

  if (queue2.length === 0) {
    log('队列为空！备忘没有被加入同步队列。可能 isConfigured() 返回了 false', 'err');
    setResult('action', prev => prev + '\n❌ 备忘未被加入同步队列！\n可能原因：FeishuAPI.isConfigured() 返回 false');
    return;
  }

  // 4. 打印队列内容
  log(`队列内容: ${JSON.stringify(queue2.map(q => ({ op: q.op, memoId: q.memoId, text: q.fields?.text })))}`, 'info');

  // 5. 触发同步
  log('步骤 3: 触发 SYNC_NOW...');
  setResult('action', prev => prev + '步骤 3: 正在同步...\n');
  const syncResult = await chrome.runtime.sendMessage({ action: 'SYNC_NOW' });
  log(`同步结果: ${JSON.stringify(syncResult).substring(0, 500)}`, syncResult?.success ? 'ok' : 'err');
  setResult('action', prev => prev + `步骤 3 结果:\n${JSON.stringify(syncResult, null, 2)}\n`);

  // 6. 检查队列是否清空
  const queueData3 = await chrome.storage.local.get('sync_queue');
  const queue3 = queueData3.sync_queue || [];
  log(`同步后队列: ${queue3.length} 条`, queue3.length === 0 ? 'ok' : 'warn');
  setResult('action', prev => prev + `步骤 4: 同步后队列剩余 ${queue3.length} 条\n`);

  if (queue3.length > 0) {
    setResult('action', prev => prev + '\n⚠️ 队列未清空，同步可能失败。请查看上方同步结果中的错误信息。');
  } else {
    setResult('action', prev => prev + '\n✅ 同步成功！请打开飞书表格确认新记录已出现。');
  }
}

async function debugIsConfigured() {
  setResult('action', '正在检查 background 中 FeishuAPI 的状态...\n');
  const res = await chrome.runtime.sendMessage({ action: 'DEBUG_IS_CONFIGURED' });
  setResult('action', JSON.stringify(res, null, 2));
  log(`isConfigured = ${res.configured}`, res.configured ? 'ok' : 'err');
  log(`rawStorage = ${JSON.stringify(res.rawStorage)}`, res.rawStorage ? 'info' : 'err');
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btn-run-all').addEventListener('click', runAll);
  document.getElementById('btn-clear').addEventListener('click', clearLog);
  document.getElementById('btn-test-conn').addEventListener('click', testConnection);
  document.getElementById('btn-first-push').addEventListener('click', firstFullPush);
  document.getElementById('btn-sync-now').addEventListener('click', syncNow);
  document.getElementById('btn-full-test').addEventListener('click', fullSyncTest);
  document.getElementById('btn-debug-cfg').addEventListener('click', debugIsConfigured);
  step0_config();
});
