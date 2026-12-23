const $ = (s) => document.querySelector(s)
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]
  )
const btn = (act, label, index = '', cls = '') =>
  `<button type="button" data-act="${act}" data-index="${index}" class="${cls}">${label}</button>`
const option = (value, label, active) =>
  `<option value="${esc(value)}" ${value === active ? 'selected' : ''}>${esc(label)}</option>`
const blank = (msg) => `<div class="blank">${msg}</div>`
const panel = (title, inner, extra = '') =>
  `<article class="panel"><div class="line"><h2>${title}</h2>${extra}</div>${inner}</article>`
const badge = (text, active = false) => `<span class="badge ${active ? 'good' : ''}">${esc(text)}</span>`
const reverse = ['OneBotV11', 'LLOneBot', 'LagrangeCore', 'Shamrock']
let installed = [],
  accountEdit
const titles = ['账号管理', '适配器', 'WebQQ', '插件与命令', '按钮工作台']
const paths = [
  'M3 20v-2a6 6 0 0 1 12 0v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M16 8h6m-3-3v6',
  'M7 3v6m10-6v6M4 9h16v2a8 8 0 0 1-16 0zm8 10v3',
  'M3 4h18v13H9l-6 4zM7 9h10m-10 4h6',
  'M4 3h16v18H4zM8 8l3 3-3 3m5 0h3',
  'M3 4h18v6H3zm0 10h8v6H3zm12 0h6v6h-6z'
]
let state,
  plugins = [],
  rules = [],
  tab = 0,
  timer,
  epoch = 0,
  selected = '',
  contacts = [],
  peer,
  editing,
  lastMessages,
  poll
const page = $('#page'),
  modal = $('dialog')
function toast(msg) {
  if (modal.open) {
    $('#error').textContent = msg
    return
  }
  $('#toast').hidden = false
  $('#toast').textContent = msg
  clearTimeout(timer)
  timer = setTimeout(() => ($('#toast').hidden = true), 4200)
}
async function api(action, data = {}) {
  const res = await fetch('/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.lainToken },
    body: JSON.stringify(data)
  })
  if (res.status === 401) {
    sessionStorage.removeItem('lainToken')
    modal.close()
    $('#shell').hidden = true
    $('#login').hidden = false
    clearInterval(poll)
    throw Error('密钥无效，请重新登录')
  }
  const body = await res.json()
  if (!res.ok) throw Error(body.error || '请求失败')
  return body.data
}
function show(title, content) {
  $('dialog h2').textContent = title
  $('#body').innerHTML = content
  $('#error').textContent = ''
  modal.showModal()
}
function canEdit() {
  return (
    state.online.some((b) => b.adapter === 'QQBot') ||
    (state.switches.some((x) => x.name === 'QQBot' && x.on) &&
      state.accounts.some((b) => b.type === 'QQBot' && [0, 2].includes(+b.model)))
  )
}
async function openTab(i) {
  $('#toast').hidden = true
  const revision = ++epoch
  peer = null
  clearInterval(poll)
  const next = await api('state')
  if (revision !== epoch) return
  state = next
  tab = i
  document.body.classList.remove('wide')
  document.body.dataset.page = i
  footer()
  $('.fold').innerHTML = icon('back')
  $('#pending').hidden = !state.failed?.length
  $('#pending').textContent = '连接失败，检查凭证后可重新加载。' + (state.failed || []).join('、')
  $('#login').hidden = true
  $('#shell').hidden = false
  $('header h1').textContent = titles[i]
  $('nav').innerHTML = titles
    .map((name, k) =>
      btn(
        'tab',
        `<svg viewBox="0 0 24 24"><path d="${paths[k]}"/></svg><span>${name}</span>`,
        k,
        i === k ? 'primary' : ''
      )
    )
    .join('')
  for (const el of document.querySelectorAll('nav button')) el.title = el.textContent
  page.innerHTML = ''
  if (i === 0) accounts()
  if (i === 1) adapters()
  if (i === 2) await webqq()
  if (i === 3 || i === 4) {
    const [data, inventory] = await Promise.all([api('plugins'), i === 4 ? api('installed') : []])
    if (revision !== epoch) return
    installed = inventory
    plugins = data
    rules = plugins.flatMap((p) => p.rules.map((r) => ({ ...r, plugin: p.name })))
    if (i === 3) registry()
    else {
      studio()
      poll = setInterval(async () => {
        if (modal.open || revision !== epoch) return
        try {
          const next = await api('installed')
          if (revision !== epoch || modal.open || JSON.stringify(installed) === JSON.stringify(next)) return
          const query = $('#findButton').value
          const expanded = new Set(
            [...document.querySelectorAll('#extensions details[open] small')].map((x) => x.textContent)
          )
          installed = next
          studio()
          $('#findButton').value = query
          filterInstalled()
          for (const detail of document.querySelectorAll('#extensions details'))
            if (expanded.has(detail.querySelector('small')?.textContent)) detail.open = true
        } catch (err) {
          if (revision === epoch) {
            clearInterval(poll)
            toast(err.message)
          }
        }
      }, 5000)
    }
  }
}
function accounts() {
  const stats = [
    ['在线 QQ', state.online.length],
    ['配置账号', state.accounts.length],
    ['启用适配器', state.switches.filter((x) => x.on).length],
    ['按钮规则', state.buttons.length]
  ]
  page.innerHTML =
    `<div class="stats">${stats.map(([k, v], i) => `<div class="panel"><span>${k}</span><strong>${v}</strong><svg viewBox="0 0 24 24"><path d="${paths[[2, 0, 1, 4][i]]}"/></svg></div>`).join('')}</div>` +
    panel(
      '在线 QQ',
      state.online
        .map(
          (b, i) =>
            `<div class="row">${face(b)}<div class="grow"><b>${esc(b.name)}</b><small>${esc(b.id)} · ${esc(b.adapter)}</small></div><span>${b.groups} 群 · ${b.friends} 好友</span>${btn('chat', '会话', i)}</div>`
        )
        .join('') || blank('暂无连接。可添加账号，或通过适配器接入反向 WebSocket。'),
      badge('实时连接', true)
    ) +
    panel(
      '连接配置',
      state.accounts
        .map(
          (b, i) =>
            `<div class="row">${badge(b.type)}<div class="grow"><b>${esc(b.name)}</b><small>${esc(b.id)} ${b.sandbox ? '· 沙盒' : ''}</small></div>${reverse.includes(b.type) ? '' : btn('editAccount', '编辑', i)}${btn('remove', '移除', i, 'danger')}</div>`
        )
        .join('') || blank('暂未添加账号'),
      btn('add', '＋ 添加账号', '', 'primary')
    ) +
    '<p>保存后自动应用，仅重新连接受影响的账号。反向 WebSocket 由客户端发起连接，移除时立即断开并拒绝该账号重新接入，重新添加后恢复。</p>'
}
function accountDialog(account) {
  accountEdit = account
  show(
    account ? '编辑账号' : '添加账号',
    '<form id="account"><label>连接类型<select name="type"><option>QQBot</option><option>Milky</option><option>Discord</option><option>Kook</option><option>OneBotV11</option><option>LLOneBot</option><option>LagrangeCore</option><option>Shamrock</option></select></label><div id="fields"></div><button class="primary">保存配置</button></form>'
  )
  const form = $('#account')
  if (account) {
    form.elements.type.value = account.type
    form.elements.type.disabled = true
  }
  accountFields()
  if (account) {
    for (const el of form.querySelectorAll('input,select')) {
      if (el.type === 'password') {
        el.required = false
        el.placeholder = '留空保留原值'
        continue
      }
      if (el.name === 'id') el.readOnly = true
      if (el.type === 'checkbox') el.checked = !!account[el.name]
      else if (account[el.name] != null) el.value = account[el.name]
    }
  }
}
function accountFields() {
  const type = $('#account select').value
  const token =
    '<label>Token<input name="token" type="password" autocomplete="new-password" required></label>'
  $('#fields').innerHTML = reverse.includes(type)
    ? `<label>QQ 号<input name="id" required inputmode="numeric"></label><p>在协议端配置 ws://127.0.0.1:${esc(state.port)}/${type}，远程使用时替换主机。保存后允许该账号重新连接。</p>`
    : type === 'QQBot'
      ? `<label>AppID<input name="id" required inputmode="numeric"></label><label>旧 Token（可选）<input name="token" type="password" autocomplete="new-password"></label><label>AppSecret<input name="secret" type="password" required autocomplete="new-password"></label><label>场景<select name="model"><option value="2">群聊与私聊</option><option value="0">群聊与频道</option><option value="1">仅频道</option></select></label><label><input name="sandbox" type="checkbox">沙盒</label><label><input name="groupAllMsg" type="checkbox">接收全量群消息（需授权）</label>`
      : type === 'Milky'
        ? `<label>主机<input name="host" required value="127.0.0.1"></label><label>端口<input name="port" type="number" required value="3000"></label><label>Token（可选）<input name="token" type="password"></label><label><input type="checkbox" name="ssl">使用 WSS</label>`
        : '<label>名称<input name="name" required></label>' + token + '<p>请在适配器页开启自动连接。</p>'
}
function adapters() {
  const notes = {
    QQBot: '官方机器人 · 群聊和私聊',
    QQGuild: '官方频道与私信',
    Milky: '正向连接 · 单实例',
    Stdin: '终端输入',
    Discord: 'Discord 自动连接',
    Kook: 'Kook 自动连接',
    WeXin: '网页版微信 · 已登录会话'
  }
  const on = state.switches.filter((x) => x.on).length
  page.innerHTML =
    '<div class="panel row hero"><div class="symbol">' +
    icon('radio') +
    '</div><div class="grow"><h2>协议适配器</h2><small>关闭连接后保留账号配置，开关立即生效</small></div>' +
    badge(on + ' / ' + state.switches.length + ' 已启用', true) +
    tool('refresh', 'refresh', '刷新') +
    '</div><div class="tiles">' +
    state.switches
      .map((a, i) => {
        const num = state.accounts.filter((b) => b.type === (a.name === 'QQGuild' ? 'QQBot' : a.name)).length
        return (
          '<article class="panel ' +
          (a.on ? 'enabled' : '') +
          '"><div class="line"><div class="symbol">' +
          icon(reverse.includes(a.name) ? 'radio' : a.name === 'Stdin' ? 'group' : 'friend') +
          '</div><div class="grow"><h2>' +
          esc(a.name === 'OneBotV11' ? 'OneBot 11' : a.name) +
          '</h2><small>' +
          esc(notes[a.name] || '反向 WebSocket') +
          '</small></div><button class="switch" role="switch" aria-label="' +
          esc(a.name) +
          '" aria-checked="' +
          a.on +
          '" data-act="toggle" data-index="' +
          i +
          '"></button></div><div class="row">' +
          badge(a.on ? '已启用' : '未启用', a.on) +
          '<small>' +
          esc(notes[a.name] ? num + ' 个配置' : 'ws://127.0.0.1:' + state.port + '/' + a.name) +
          '</small></div></article>'
        )
      })
      .join('') +
    '</div><div class="center">' +
    btn('add', '＋ 添加账号', '', 'primary') +
    '</div>'
}
function registry() {
  page.innerHTML = `<div class="line"><b>${plugins.length} 个插件 · ${rules.length} 条规则</b><input id="filter" placeholder="搜索插件、正则或方法"></div><div id="registry"></div>`
  filterRules()
}
function filterRules() {
  const q = $('#filter').value.toLowerCase()
  $('#registry').innerHTML =
    plugins
      .map((p) => {
        const rows = p.rules.filter((r) => [p.name, r.fnc, r.reg].join(' ').toLowerCase().includes(q))
        if (!rows.length && !p.name.toLowerCase().includes(q)) return ''
        return `<details class="panel" ${q ? 'open' : ''}><summary>${esc(p.name)}　${badge(rows.length + ' 条')}</summary>${rows.map((r) => `<div class="row"><div class="grow"><code>/${esc(r.reg)}/${esc(r.flags)}</code><small>${esc(r.event)} · ${esc(r.fnc)} ${esc(r.permission)}</small></div>${btn('bind', '配置按钮', r.id)}</div>`).join('') || blank(p.unavailable ? '构造插件失败' : '没有注册命令正则')}</details>`
      })
      .join('') || blank('没有匹配的插件')
}
function studio() {
  page.innerHTML =
    panel(
      '回复样式',
      state.buttons
        .map(
          (x, i) =>
            `<div class="row"><div class="grow"><b>${esc(x.name)}</b><small>${esc(x.command || x.plugin + ' · ' + x.reg)}</small></div>${btn('edit', '编辑', i)}${btn('delete', '删除', i, 'danger')}</div>`
        )
        .join('') || blank('尚未创建样式。可指定一条命令，或从插件列表选择正则。'),
      btn('edit', '＋ 新建样式', '', 'primary')
    ) + '<p>保存后自动加载到 QQBot。默认保留原回复自带的按钮。</p>'
  page.insertAdjacentHTML('beforeend', '<div id="defaults"></div><div id="inventory"></div>')
  const globals = installed.filter((x) => x.global)
  $('#defaults').innerHTML = panel(
    '全局默认按钮',
    globals.map(installedRow).join('') || blank('未加载全局按钮插件。请检查 plugins/button/全局按钮.js。'),
    badge('兜底规则')
  )
  const search = '<input id="findButton" placeholder="搜索插件、文件、正则或方法">'
  $('#inventory').innerHTML = panel('已安装按钮插件', '<div id="extensions"></div>', search)
  filterInstalled()
  if (!canEdit())
    page.insertAdjacentHTML('afterbegin', '<p>可预先编辑已安装的按钮。启用 QQBot 后即可用于回复。</p>')
}
function installedRow(x) {
  if (x.inactive) return `<p>${esc(x.inactive)}。模块成功加载后可编辑。</p>`
  const actions =
    btn('custom', '调整', x.id) +
    btn('disable', x.disabled ? '启用' : '停用', x.id) +
    (x.custom ? btn('restore', '恢复', x.id) : '')
  return `<div class="row extension"><div class="grow"><b>${esc(x.name)} · ${esc(x.fnc)}</b>　${badge(x.disabled ? '已停用' : x.custom ? '自定义' : x.dynamic ? '动态' : '原版', !x.disabled && x.custom)}
 <small>${esc(x.source || x.file)} · 优先级 ${esc(x.priority)}</small><code>${esc(x.reg || '匹配全部消息')}</code>
 <div class="samples">${(x.rows || [])
   .flat()
   .map((b) => `<span class="s${b.style}">${esc(b.text)}</span>`)
   .join('')}</div></div><div class="ops">${actions}</div></div>`
}
function filterInstalled() {
  const q = $('#findButton').value.toLowerCase()
  const byFile = new Map()
  for (const x of installed) {
    if (x.global || ![x.file, x.source, x.name, x.reg, x.fnc].join(' ').toLowerCase().includes(q)) continue
    if (!byFile.has(x.file)) byFile.set(x.file, [])
    byFile.get(x.file).push(x)
  }
  $('#extensions').innerHTML =
    [...byFile]
      .map(
        ([file, items]) =>
          `<details ${q ? 'open' : ''}><summary>${esc(items[0].name)} · ${items[0].inactive ? '未加载' : items.length + ' 条'}<small>${esc(file)}</small></summary>${items.map(installedRow).join('')}</details>`
      )
      .join('') || blank('没有匹配的按钮插件')
}
const fresh = () => ({ text: '', input: '', style: 1, send: true })
function editor(data = {}, isInstalled = false) {
  if (!isInstalled && !canEdit()) return toast('请先启用 QQBot 并添加账号')
  if (data.ruleId && !rules.some((r) => r.id === data.ruleId))
    return toast('原命令已卸载或发生变化，请重新选择插件命令')
  editing = structuredClone({ ...data, rows: data.rows || [[fresh()]], isInstalled })
  const scope = data.scope || 'original'
  const match = isInstalled
    ? `<p>${esc(data.file)} · ${esc(data.fnc)}</p><code>${esc(data.reg || '全局默认规则')}</code>
  <label>生效场景<select name="scope">${[
    ['original', '沿用原插件判断'],
    ['group', '仅群聊'],
    ['private', '仅私聊'],
    ['all', '群聊与私聊']
  ]
    .map(([k, v]) => option(k, v, scope))
    .join('')}</select></label>
  <label>优先级（数字越小越先匹配）<input required name="priority" type="number" min="-999999" max="999999" value="${esc(data.priority)}"></label>
  ${data.dynamic && !data.rows ? '<p>原按钮由代码动态生成，请设置替代布局。恢复后将继续按原逻辑生成。</p>' : ''}`
    : `<label>样式名称<input required name="name" maxlength="64" value="${esc(data.name)}" placeholder="例如 帮助菜单"></label>
 <label>匹配方式<select name="ruleId">${option('', '精确命令', data.ruleId)}${rules.map((r) => option(r.id, r.plugin + ' · /' + r.reg + '/' + r.flags, data.ruleId)).join('')}</select></label>
 <label id="command" ${data.ruleId ? 'hidden' : ''}>触发命令<input name="command" value="${esc(data.command)}" placeholder="#帮助"></label>`
  show(
    isInstalled ? (data.global ? '调整全局默认按钮' : '调整已安装规则') : '编辑回复按钮',
    `<form id="editor">${match}
 <div class="line"><b>按钮布局</b><label><input type="checkbox" name="small" ${data.small ? 'checked' : ''}>小按钮</label></div>
 <label><input type="checkbox" name="replaceKeyboard" ${data.replaceKeyboard ? 'checked' : ''}>替换回复自带的按钮</label>
 <div id="rows"></div>${btn('row', '＋ 新增一行')}<p>预览</p><div id="preview"></div>
 <button class="primary">${isInstalled ? '保存并立即应用' : '保存为按钮插件'}</button></form>`
  )
  draw()
}
function draw() {
  $('#rows').innerHTML = editing.rows
    .map(
      (row, i) =>
        `<fieldset><legend>第 ${i + 1} 行</legend>${row
          .map((b, j) => {
            const key = i + ':' + j,
              k = b.link != null ? 'link' : b.callback != null ? 'callback' : 'input'
            return `<div class="controls" data-pos="${key}"><input aria-label="按钮文字" placeholder="按钮文字" required maxlength="40" data-key="text" value="${esc(b.text)}">
  <select aria-label="按钮动作" data-key="action">${option('send', '发送命令', k === 'input' && b.send ? 'send' : k)}${option('input', '填入输入框', !b.send ? k : '')}${option('link', '打开网址', k)}${option('callback', '回调', k)}</select>
  <input aria-label="操作内容" required placeholder="命令、网址或回调值" data-key="${k}" value="${esc(b[k])}">
  <select aria-label="颜色" data-key="style">${option(1, '蓝色', b.style)}${option(0, '灰色', b.style)}</select>
  <label><input type="checkbox" data-key="permission" ${b.permission ? 'checked' : ''}>管理</label>${btn('cut', '×', key)}</div>`
          })
          .join('')}${row.length < 5 ? btn('plus', '＋ 按钮', i) : ''}</fieldset>`
    )
    .join('')
  preview()
}
function preview() {
  $('#preview').className = $('#editor').elements.small.checked ? 'mini' : ''
  $('#preview').innerHTML = editing.rows
    .map(
      (row) =>
        '<div>' +
        row.map((b) => `<span class="s${b.style}">${esc(b.text || '按钮')}</span>`).join('') +
        '</div>'
    )
    .join('')
}
function control(input) {
  const [i, j] = input.closest('[data-pos]').dataset.pos.split(':')
  const b = editing.rows[i][j],
    k = input.dataset.key,
    v = input.value
  if (k === 'action') {
    const val = b.input ?? b.callback ?? b.link
    delete b.input
    delete b.link
    delete b.callback
    b[v === 'send' ? 'input' : v] = val
    b.send = v === 'send'
    draw()
  } else {
    b[k] = k === 'permission' ? (input.checked ? 'admin' : undefined) : k === 'style' ? +v : v
    preview()
  }
}
const icons = {
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l4 2',
  friend: 'M3 20v-2a5 5 0 0 1 10 0v2 M8 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 1 0 0 7M15 3q7 3.5 0 7m1 3q5 0 5 7',
  group: paths[2],
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  send: 'M21 3L3 10l8 3 3 8zM11 13L21 3',
  smile: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 9h.1M16 9h.1M8 14q4 5 8 0',
  expand: 'M14 3h7v7m0-7-7 7M3 14v7h7m-7 0 7-7',
  radio: 'M13 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0M8 8q-4 4 0 8m8-8q4 4 0 8M5 5q-7 7 0 14M19 5q7 7 0 14',
  exit: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  back: 'M15 5l-7 7 7 7',
  refresh: 'M20 10a8 8 0 1 0 0 5m0-11v6h-6'
}
const icon = (k) => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + icons[k] + '"/></svg>'
const tool = (act, k, label) =>
  '<button type="button" class="tool" title="' +
  label +
  '" aria-label="' +
  label +
  '" data-act="' +
  act +
  '">' +
  icon(k) +
  '</button>'
const face = (x) =>
  '<div class="avatar">' +
  (x.avatar ? '<img referrerpolicy="no-referrer" loading="lazy" src="' + esc(x.avatar) + '" alt="">' : '') +
  icon(x.type === 'group' ? 'group' : 'friend') +
  '</div>'
document.addEventListener(
  'error',
  (e) => {
    if (e.target.tagName !== 'IMG') return
    if (e.target.closest('.bubble .text')) e.target.replaceWith('图片加载失败或链接已过期')
    else e.target.hidden = true
  },
  true
)
const role = (r) => ({ owner: '群主', admin: '管理员', member: '成员' })[r] || ''
function footer() {
  const b = state.online.find((x) => x.id === selected) || state.online[0]
  $('footer').innerHTML =
    (b
      ? '<button data-act="tab" data-index="2" class="identity">' +
        face(b) +
        '<div class="grow">' +
        esc(b.name) +
        '<small>' +
        esc(b.id) +
        '</small></div></button>'
      : '<div class="grow">暂无在线账号</div>') + tool('logout', 'exit', '退出登录')
}
let category = 'recent',
  older = [],
  details,
  firstLoad
const same = (a, b) => a?.type === b?.type && a?.peer === b?.peer
function timeLabel(t) {
  if (!t) return ''
  const d = new Date(t)
  return d.toDateString() === new Date().toDateString()
    ? d.toTimeString().slice(0, 5)
    : d.getMonth() + 1 + '/' + d.getDate()
}
async function webqq() {
  if (!state.online.length) {
    page.innerHTML = panel('WebQQ', blank('尚无在线 QQ 账号，请连接后刷新。'), btn('refresh', '刷新'))
    return
  }
  if (!state.online.some((x) => x.id === selected)) selected = state.online[0].id
  const b = state.online.find((x) => x.id === selected)
  contacts = []
  firstLoad = true
  category = 'recent'
  page.innerHTML =
    '<div class="chat panel"><div class="peers"><div class="categories">' +
    ['最近', '好友', '群组']
      .map((s, i) =>
        btn('category', icon(['clock', 'friend', 'group'][i]) + s, ['recent', 'friend', 'group'][i])
      )
      .join('') +
    tool('search', 'search', '搜索联系人') +
    '</div><input hidden id="search" placeholder="搜索名称或号码"><div id="list"></div><div class="picker">' +
    face(b) +
    '<select id="qq" aria-label="当前 QQ">' +
    state.online.map((x) => option(x.id, x.name + ' · ' + x.id + ' / ' + x.adapter, selected)).join('') +
    '</select>' +
    tool('refresh', 'refresh', '刷新连接列表') +
    '</div></div><div class="conversation"><div id="title">选择会话</div><div id="messages">' +
    blank('从左侧选择一位好友或一个群组') +
    '</div><div class="composer"><div id="emoji" hidden>' +
    Array.from('😀😁😂🥹😊😍😆😅😉😎😭🤔👍👏🎉❤🌹')
      .map((x) => btn('emoji', x, x))
      .join('') +
    '</div>' +
    tool('smile', 'smile', '表情') +
    '<form id="send"><input required maxlength="2000" placeholder="输入消息…" autocomplete="off" disabled><button class="primary" title="发送" aria-label="发送" disabled>' +
    icon('send') +
    '</button></form></div></div></div>' +
    tool('expand', 'expand', '切换全屏')
  const rev = epoch
  await sync(rev)
  if (rev !== epoch) return
  // Only request missing names for visible QQBot groups. Never scan a whole address book.
  if (b.adapter === 'QQBot') fillGroupNames(rev, selected)
  let busy = false
  poll = setInterval(async () => {
    if (busy || document.hidden || rev !== epoch) return
    busy = true
    try {
      await sync(rev)
    } catch (e) {
      if (rev === epoch) toast(e.message)
    } finally {
      busy = false
    }
  }, 4000)
}
async function fillGroupNames(rev, id) {
  const requested = new Set()
  while (rev === epoch && !$('#shell').hidden) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    if (rev !== epoch || $('#shell').hidden) return
    if (document.hidden || category !== 'group' || $('#search').value) continue
    const list = $('#list')
    const bounds = list.getBoundingClientRect()
    if (!bounds.height) continue
    const item = Array.from(list.querySelectorAll('[data-act=peer]')).find((el) => {
      const c = contacts[el.dataset.index]
      if (
        !c ||
        c.type !== 'group' ||
        requested.has(c.peer) ||
        same(c, peer) ||
        ![c.peer, c.label].includes(c.name)
      )
        return false
      const rect = el.getBoundingClientRect()
      return rect.bottom > bounds.top && rect.top < bounds.bottom
    })
    if (!item) continue
    const c = contacts[item.dataset.index]
    requested.add(c.peer)
    try {
      const { contact } = await api('detail', { id, type: 'group', peer: c.peer })
      if (rev !== epoch) return
      const current = contacts.find((x) => same(x, c))
      if (current && contact.name !== c.name && contact.name !== c.peer) {
        Object.assign(current, contact)
        contactList()
      }
    } catch {
      return
    }
  }
}
function contactList() {
  const q = $('#search').value.trim().toLowerCase()
  for (const el of document.querySelectorAll('.categories [data-index]'))
    el.classList.toggle('active', el.dataset.index === category)
  const html = contacts
    .map((raw, i) => {
      const active = same(raw, peer)
      const c = active && details ? details : raw
      if (
        q
          ? ![c.name, c.nickname, c.label, c.peer].join(' ').toLowerCase().includes(q)
          : category === 'recent'
            ? !c.time
            : category !== c.type
      )
        return ''
      return btn(
        'peer',
        face(c) +
          '<div class="grow"><div class="label"><b>' +
          esc(c.name) +
          '</b><time>' +
          timeLabel(c.time) +
          '</time></div><small>' +
          esc(c.preview || [c.label || c.peer, c.count && c.count + ' 人'].filter(Boolean).join(' · ')) +
          '</small></div>',
        i,
        active ? 'selected' : ''
      )
    })
    .join('')
  $('#list').innerHTML =
    html || blank(q ? '找不到匹配的联系人' : category === 'recent' ? '暂无近期消息' : '暂无联系人')
}
async function sync(rev) {
  const data = await api('contacts', { id: selected })
  if (rev !== epoch) return
  if (firstLoad || JSON.stringify(data) !== JSON.stringify(contacts)) {
    contacts = data
    if (firstLoad && !data.some((x) => x.time))
      category = data.some((x) => x.type === 'group') ? 'group' : data.length ? 'friend' : 'recent'
    firstLoad = false
    if (peer && details) {
      const current = data.find((x) => same(x, peer))
      if (current) details = { ...details, time: current.time, preview: current.preview }
    }
    contactList()
  }
  if (peer) await messages()
}
function title(c) {
  const sub = [
    c.type === 'group' ? '群聊' : '好友',
    c.label || c.peer,
    c.count && c.count + ' 人',
    role(c.role) && '机器人为' + role(c.role)
  ]
    .filter(Boolean)
    .join(' · ')
  $('#title').innerHTML =
    tool('back', 'back', '会话列表') +
    face(c) +
    '<div class="grow"><b>' +
    esc(c.name) +
    '</b><small title="' +
    esc(sub) +
    '">' +
    esc(sub) +
    '</small></div>' +
    tool('info', 'friend', '会话资料')
}
async function choose(c) {
  peer = c
  older = []
  details = null
  lastMessages = null
  $('.chat').classList.add('opened')
  title(c)
  contactList()
  $('#messages').textContent = ''
  $('#send input').value = ''
  $('#send input').disabled = false
  $('#send button').disabled = false
  $('#emoji').hidden = true
  await Promise.all([
    messages(),
    api('detail', { id: selected, type: c.type, peer: c.peer }).then((data) => {
      if (peer !== c) return
      older = data.older
      details = { ...c, ...data.contact }
      if (details.name === details.peer) details.name = c.name
      title(details)
      contactList()
      return messages()
    })
  ])
}
function messageBody(x) {
  let html = '',
    start = 0
  for (const [i, url] of (x.images || []).entries()) {
    const offset = x.offsets?.[i] ?? x.text.length
    html +=
      esc(x.text.slice(start, offset)) +
      '<img src="' +
      esc(url) +
      '" referrerpolicy="no-referrer" alt="图片">'
    start = offset + '[图片]'.length
  }
  return html + esc(x.text.slice(start))
}
let ticket = 0
async function messages() {
  const current = peer,
    seq = ++ticket
  const items = await api('messages', { id: selected, type: current.type, peer: current.peer })
  if (seq !== ticket || current !== peer || tab !== 2) return
  const ids = new Set(items.map((x) => x.mid).filter(Boolean))
  const all = older
    .filter((x) => !ids.has(x.mid))
    .concat(items)
    .sort((a, b) => a.time - b.time)
  const node = $('#messages'),
    json = JSON.stringify(all)
  if (json === lastMessages) return
  const bottom = !lastMessages || node.scrollHeight - node.scrollTop - node.clientHeight < 80
  lastMessages = json
  node.innerHTML =
    all
      .map(
        (x) =>
          '<div class="bubble ' +
          (x.own ? 'mine' : '') +
          '">' +
          face(x) +
          '<div><small>' +
          esc(x.name) +
          ' ' +
          [role(x.role), x.level && 'Lv.' + x.level, x.title]
            .filter(Boolean)
            .map((t) => badge(t))
            .join(' ') +
          '</small><div class="text">' +
          messageBody(x) +
          '</div><small>' +
          timeLabel(x.time) +
          '</small></div></div>'
      )
      .join('') || blank('暂无可用的历史消息')
  if (bottom) node.scrollTop = node.scrollHeight
}
async function changed(action, data) {
  const result = await api(action, data)
  modal.close()
  await openTab(tab)
  if (reverse.includes(data.type)) toast('反向连接设置已生效')
  else
    toast('配置已应用 · 启动 ' + (result.started || 0) + ' 个连接，停止 ' + (result.stopped || 0) + ' 个连接')
}
async function click({ act, index: i }) {
  switch (act) {
    case 'logout':
      sessionStorage.removeItem('lainToken')
      location.reload()
      break
    case 'close':
      modal.close()
      break
    case 'refresh':
      await openTab(tab)
      break
    case 'tab':
      await openTab(+i)
      break
    case 'add':
      accountDialog()
      break
    case 'editAccount':
      accountDialog(state.accounts[i])
      break
    case 'reload':
      await changed('reload', {})
      break
    case 'remove': {
      const b = state.accounts[i]
      if (
        confirm(
          reverse.includes(b.type)
            ? '立即断开 ' + b.id + ' 并禁止该协议重新接入？'
            : '移除 ' + b.type + ' ' + b.id + ' 的连接配置？'
        )
      )
        await changed('remove', b)
      break
    }
    case 'toggle': {
      const a = state.switches[i]
      await changed('toggle', { name: a.name, on: !a.on })
      break
    }
    case 'chat':
      selected = state.online[i].id
      await openTab(2)
      break
    case 'fold':
      document.body.classList.toggle('folded')
      break
    case 'expand':
      document.body.classList.toggle('wide')
      break
    case 'category':
      category = i
      $('#search').value = ''
      contactList()
      break
    case 'search':
      $('#search').hidden = !$('#search').hidden
      $('#search').value = ''
      contactList()
      $('#search').focus()
      break
    case 'back':
      $('.chat').classList.remove('opened')
      break
    case 'peer':
      await choose(contacts[i])
      break
    case 'smile':
      $('#emoji').hidden = !$('#emoji').hidden
      break
    case 'emoji': {
      const el = $('#send input')
      if (!el.disabled) el.setRangeText(i, el.selectionStart, el.selectionEnd, 'end')
      $('#emoji').hidden = true
      el.focus()
      break
    }
    case 'info': {
      const c = details || peer
      show(
        '会话资料',
        '<div class="row">' +
          face(c) +
          '<div class="grow"><b>' +
          esc(c.name) +
          '</b><small>' +
          esc(c.label || c.peer) +
          '</small></div></div>' +
          [
            ['昵称', c.nickname],
            ['群人数', c.count],
            ['机器人身份', role(c.role)],
            ['群介绍', c.memo],
            ['会话 ID', c.peer !== c.label && c.peer]
          ]
            .filter((x) => x[1])
            .map(([k, v]) => '<div class="row">' + k + '<div class="grow">' + esc(v) + '</div></div>')
            .join('')
      )
      break
    }
    case 'custom':
      editor(
        installed.find((x) => x.id === i),
        true
      )
      break
    case 'disable':
    case 'restore': {
      const item = installed.find((x) => x.id === i)
      if (act === 'restore' && !confirm('恢复这条规则的原始布局、优先级和启用状态？')) break
      await api('updateInstalled', {
        id: i,
        reset: act === 'restore',
        disabled: !item.disabled,
        enable: item.disabled
      })
      await openTab(4)
      toast('规则已更新')
      break
    }
    case 'bind':
      editor(
        state.buttons.find((b) => b.ruleId === i) || { ruleId: i, name: rules.find((r) => r.id === i).plugin }
      )
      break
    case 'edit':
      editor(state.buttons[i])
      break
    case 'delete':
      if (confirm('删除这条按钮规则？')) {
        await api('deleteButton', { id: state.buttons[i].id })
        await openTab(tab)
      }
      break
    case 'cut': {
      const [x, y] = i.split(':')
      editing.rows[x].splice(y, 1)
      if (!editing.rows[x].length) editing.rows.splice(x, 1)
      if (!editing.rows.length) editing.rows.push([fresh()])
      draw()
      break
    }
    case 'plus':
      editing.rows[i].push(fresh())
      draw()
      break
    case 'row':
      if (editing.rows.length < 5) {
        editing.rows.push([fresh()])
        draw()
      } else toast('最多 5 行')
      break
  }
}
async function submit(form) {
  const data = Object.fromEntries(new FormData(form))
  if (form.getAttribute('id') === 'login') {
    sessionStorage.lainToken = form.querySelector('input').value.trim()
    form.reset()
    await openTab(0)
  } else if (form.getAttribute('id') === 'account') {
    await changed(accountEdit ? 'edit' : 'add', {
      ...data,
      type: accountEdit?.type || data.type,
      id: accountEdit?.id || data.id,
      port: +data.port,
      model: +data.model,
      sandbox: !!data.sandbox,
      ssl: !!data.ssl,
      groupAllMsg: !!data.groupAllMsg
    })
  } else if (form.getAttribute('id') === 'editor') {
    await api(editing.isInstalled ? 'updateInstalled' : 'saveButton', {
      id: editing.id,
      rows: editing.rows,
      ...data,
      priority: Number(data.priority),
      replaceKeyboard: !!data.replaceKeyboard,
      small: !!data.small
    })
    modal.close()
    await openTab(4)
    toast(editing.isInstalled ? '自定义布局已生效，原文件保持不变' : '已保存到 WebUI 按钮插件')
  } else if (form.getAttribute('id') === 'send') {
    const input = form.querySelector('input'),
      current = peer
    await api('send', { id: selected, peer: peer.peer, type: peer.type, text: input.value })
    if (current === peer && tab === 2) {
      input.value = ''
      await messages()
    }
  }
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]')
  if (el) click(el.dataset).catch((e) => toast(e.message))
})
document.addEventListener('submit', (e) => {
  e.preventDefault()
  const form = e.target,
    button = form.querySelector('button:not([type="button"])')
  if (button.disabled) return
  button.disabled = true
  submit(form)
    .catch((e) => toast(e.message))
    .finally(() => (button.disabled = false))
})
document.addEventListener('input', ({ target: t }) => {
  if (t.id === 'findButton') filterInstalled()
  if (t.id === 'filter') filterRules()
  if (t.id === 'search') contactList()
  if (t.name === 'type') accountFields()
  if (t.name === 'ruleId') $('#command').hidden = !!t.value
  if (t.name === 'small') preview()
  if (t.dataset.key) control(t)
  if (t.id === 'qq') {
    selected = t.value
    openTab(2).catch((e) => toast(e.message))
  }
})
if (sessionStorage.lainToken) openTab(0).catch((e) => toast(e.message))
