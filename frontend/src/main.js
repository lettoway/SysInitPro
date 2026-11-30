const app = () => window.go?.main?.App;
let catalog = null;
const selectedPlugins = new Set();
const EXT_PREFS_KEY = 'sysinitpro_v10_prefs_v1';
let savedHostsCache = [];

function $(id) { return document.getElementById(id); }

function ensureContainerBefore(targetId, newId) {
  let el = $(newId);
  if (el) return el;
  const target = $(targetId);
  if (!target || !target.parentNode) return null;
  el = document.createElement('div');
  el.id = newId;
  target.parentNode.insertBefore(el, target);
  return el;
}

function ensureContainerAfter(targetId, newId) {
  let el = $(newId);
  if (el) return el;
  const target = $(targetId);
  if (!target || !target.parentNode) return null;
  el = document.createElement('div');
  el.id = newId;
  target.parentNode.insertBefore(el, target.nextSibling);
  return el;
}

function loadLocalPrefs() {
  try {
    return JSON.parse(localStorage.getItem(EXT_PREFS_KEY) || '{}');
  } catch (_) {
    return {};
  }
}

function saveLocalPrefs(patch) {
  try {
    const cur = loadLocalPrefs();
    localStorage.setItem(EXT_PREFS_KEY, JSON.stringify({ ...cur, ...patch }));
  } catch (_) {}
}

function appendLog(line) {
  const el = $('v10-log-console');
  if (!el) return;
  el.textContent += (el.textContent ? '\n' : '') + line;
  el.scrollTop = el.scrollHeight;
}

function setTaskUI(state, text) {
  const badge = $('task-badge');
  if (!badge) return;
  badge.className = 'status-pill ' + state;
  badge.textContent = text;
  const running = state === 'running';
  if ($('btn-owrt-build')) $('btn-owrt-build').disabled = running;
  if ($('btn-owrt-cancel')) $('btn-owrt-cancel').disabled = !running;
}

// --- 高危操作二次确认 ---
let pendingDangerFn = null;
function confirmDangerAction(title, desc, fn) {
  $('confirm-title').textContent = '⚠️ ' + title;
  $('confirm-desc').textContent = desc;
  pendingDangerFn = fn;
  $('confirm-modal').style.display = 'flex';
}
$('btn-confirm-cancel')?.addEventListener('click', () => {
  pendingDangerFn = null;
  $('confirm-modal').style.display = 'none';
});
$('btn-confirm-ok')?.addEventListener('click', async () => {
  const fn = pendingDangerFn;
  pendingDangerFn = null;
  $('confirm-modal').style.display = 'none';
  if (fn) await fn();
});

// --- 标签页切换 ---
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    $(btn.dataset.tab).classList.add('active');
  });
});

// --- 可视化表单 <-> JSON 双向同步引擎（支持嵌套 SSH 对象展开） ---
const FIELD_LABELS = {
  pve_ssh: 'PVE 宿主机 SSH 连接',
  openwrt_ssh: 'OpenWrt 旁路由 SSH 连接（选填）',
  zorin_ssh: 'Zorin / Linux 虚拟机 SSH 连接（选填）',
  ikuai_vmid: '爱快 (iKuai) 虚拟机编号',
  openwrt_vmid: 'OpenWrt 虚拟机编号',
  zorin_vmid: 'Zorin 虚拟机编号',
  repo_source: 'PVE 软件源镜像',
  host: '主机 IP 地址',
  port: 'SSH 端口',
  user: 'SSH 用户名',
  password: 'SSH 密码',
  private_key: '私钥路径（选填）',
  server_alias: '服务器备注别名',
  server_ip: 'VPS 公网 IP 地址',
  init_user: '初始登录用户名',
  init_password: '初始登录密码',
  old_ssh_port: '当前 SSH 端口',
  new_ssh_port: '新 SSH 端口（防扫描）',
  new_user: '新建管理员用户名',
  public_key: 'SSH 公钥内容（选填）',
  disable_root: '禁止 Root 直接登录',
  disable_pass: '禁用密码登录（仅限密钥）',
  enable_ufw: '启用 UFW 防火墙',
  extra_ports: '额外放行端口（逗号分隔）'
};

const FIELD_HINTS = {
  ikuai_vmid: 'PVE 左侧栏编号如 100，无则留空',
  openwrt_vmid: 'PVE 左侧栏编号如 101，无则留空',
  zorin_vmid: 'PVE 左侧栏编号如 102，无则留空',
  repo_source: '填 tuna / ustc 或留空默认',
  host: '例如 192.168.100.2',
  port: '默认 22',
  user: '默认 root',
  password: '输入 SSH 登录密码',
  server_alias: '自定义名称，如 东京VPS',
  server_ip: '云厂商控制台查看，如 45.x.x.x',
  init_user: '新购 VPS 通常为 root 或 ubuntu',
  init_password: '云厂商控制台获取的初始密码',
  old_ssh_port: '默认 22',
  new_ssh_port: '建议 10000-65535，如 22022',
  new_user: '日常登录账号，如 admin',
  public_key: '本机 ~/.ssh/id_ed25519.pub 整行内容',
  extra_ports: '例如 80, 443'
};

function createPrimitiveControl(key, val, onChange) {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
  const labelText = FIELD_LABELS[key] || key;
  const hint = FIELD_HINTS[key] || '';

  if (typeof val === 'boolean') {
    wrap.style.justifyContent = 'center';
    wrap.innerHTML = `
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;padding-top:10px;">
        <input type="checkbox" ${val ? 'checked' : ''} />
        <span>${labelText}</span>
      </label>
    `;
    const cb = wrap.querySelector('input');
    cb.addEventListener('change', () => onChange(cb.checked));
  } else if (typeof val === 'number') {
    wrap.innerHTML = `
      <label style="font-size:12px;color:var(--muted);">${labelText}</label>
      <input type="number" value="${val}" placeholder="${hint}" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;" />
    `;
    const inp = wrap.querySelector('input');
    inp.addEventListener('input', () => onChange(Number(inp.value) || 0));
  } else if (Array.isArray(val)) {
    const isNumArr = val.some(x => typeof x === 'number') || /id|port|order/i.test(key);
    wrap.innerHTML = `
      <label style="font-size:12px;color:var(--muted);">${labelText}</label>
      <input type="text" value="${val.join(', ')}" placeholder="${hint || '多个用逗号分隔'}" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;" />
    `;
    const inp = wrap.querySelector('input');
    inp.addEventListener('input', () => {
      const parts = inp.value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
      onChange(isNumArr ? parts.map(s => (/^\d+$/.test(s) ? Number(s) : s)) : parts);
    });
  } else {
    const isPass = /pass|secret|token/i.test(key);
    wrap.innerHTML = `
      <label style="font-size:12px;color:var(--muted);">${labelText}</label>
      <input type="${isPass ? 'password' : 'text'}" value="${val ?? ''}" placeholder="${hint}" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;" />
    `;
    const inp = wrap.querySelector('input');
    inp.addEventListener('input', () => onChange(inp.value));
  }
  return wrap;
}

function renderVisualFormFromTextarea(formContainer, textareaEl, prefKey) {
  if (!formContainer || !textareaEl) return;
  let data = {};
  try {
    data = JSON.parse(textareaEl.value || '{}');
  } catch (e) {
    formContainer.innerHTML = `<div style="color:#fca5a5;font-size:12px;">JSON 格式解析异常，请修正后同步：${e.message}</div>`;
    return;
  }

  const syncBack = () => {
    textareaEl.value = JSON.stringify(data, null, 2);
    saveLocalPrefs({ [prefKey]: textareaEl.value });
  };

  formContainer.innerHTML = '';
  const basicGrid = document.createElement('div');
  basicGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;background:#0f172a;border:1px solid var(--border);border-radius:8px;padding:12px;';

  const nestedCards = [];

  Object.entries(data).forEach(([key, val]) => {
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      const subCard = document.createElement('div');
      subCard.style.cssText = 'margin-top:10px;background:#0f172a;border:1px solid var(--border);border-radius:8px;padding:10px 12px;';
      const title = document.createElement('div');
      title.style.cssText = 'font-size:12px;font-weight:600;color:#93c5fd;margin-bottom:8px;';
      title.textContent = '🔌 ' + (FIELD_LABELS[key] || key);
      subCard.appendChild(title);

      const subGrid = document.createElement('div');
      subGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;';
      Object.entries(val).forEach(([subKey, subVal]) => {
        if (subVal !== null && typeof subVal === 'object') return;
        subGrid.appendChild(createPrimitiveControl(subKey, subVal, (newSubVal) => {
          data[key][subKey] = newSubVal;
          syncBack();
        }));
      });
      subCard.appendChild(subGrid);
      nestedCards.push(subCard);
    } else {
      basicGrid.appendChild(createPrimitiveControl(key, val, (newVal) => {
        data[key] = newVal;
        syncBack();
      }));
    }
  });

  if (basicGrid.children.length > 0) formContainer.appendChild(basicGrid);
  nestedCards.forEach(c => formContainer.appendChild(c));
}

function setupEnhancedFormPanel(textareaId, wrapperId, prefKey, role) {
  const ta = $(textareaId);
  const wrap = ensureContainerBefore(textareaId, wrapperId);
  if (!ta || !wrap) return;

  ta.style.display = 'none';
  wrap.style.marginBottom = '10px';
  wrap.innerHTML = `
    <div id="${wrapperId}-vault" style="margin-bottom:8px;"></div>
    ${role === 'vps' ? `<div id="vps-probe-bar" style="margin-bottom:8px;"></div>` : ''}
    <div id="${wrapperId}-fields"></div>
    <div style="margin-top:8px;display:flex;gap:8px;align-items:center;">
      <button type="button" id="${wrapperId}-toggle-json" class="btn btn-sm">🧩 切换高级 JSON 视图</button>
      <span style="font-size:11px;color:var(--muted);">可视化表单与底层 JSON 实时双向同步</span>
    </div>
  `;

  const fieldsEl = $(`${wrapperId}-fields`);
  renderVisualFormFromTextarea(fieldsEl, ta, prefKey);

  $(`${wrapperId}-toggle-json`).addEventListener('click', () => {
    const showJson = ta.style.display === 'none';
    ta.style.display = showJson ? 'block' : 'none';
    if (!showJson) renderVisualFormFromTextarea(fieldsEl, ta, prefKey);
  });

  ta.addEventListener('input', () => {
    saveLocalPrefs({ [prefKey]: ta.value });
    renderVisualFormFromTextarea(fieldsEl, ta, prefKey);
  });

  renderHostVaultBar($(`${wrapperId}-vault`), role, (h) => {
    try {
      const cur = JSON.parse(ta.value || '{}');
      if (cur.pve_ssh && typeof cur.pve_ssh === 'object') {
        cur.pve_ssh.host = h.host;
        cur.pve_ssh.port = h.port || '22';
        cur.pve_ssh.user = h.user || 'root';
        if (h.password) cur.pve_ssh.password = h.password;
      }
      if ('server_ip' in cur) cur.server_ip = h.host;
      if ('old_ssh_port' in cur) cur.old_ssh_port = Number(h.port) || 22;
      if ('init_user' in cur) cur.init_user = h.user || 'root';
      if ('init_password' in cur && h.password) cur.init_password = h.password;
      if ('server_alias' in cur && h.name) cur.server_alias = h.name;
      ta.value = JSON.stringify(cur, null, 2);
      saveLocalPrefs({ [prefKey]: ta.value });
      renderVisualFormFromTextarea(fieldsEl, ta, prefKey);
    } catch (_) {}
    if (role === 'pve') {
      if ($('pve-host')) $('pve-host').value = h.port && h.port !== '22' ? `${h.host}:${h.port}` : h.host;
      if ($('pve-user')) $('pve-user').value = h.user;
      if ($('pve-pass') && h.password) $('pve-pass').value = h.password;
    }
  });

  if (role === 'vps') {
    mountVPSProbeAndReinstallUI();
  }
}

// --- VPS 连通性 + 自带功能体检 + 云镜像/容器双引擎重装 ---
function getCurrentVPSConn() {
  try {
    const obj = JSON.parse($('vps-sec-json')?.value || '{}');
    return {
      host: (obj.server_ip || obj.Host || '').trim(),
      port: Number(obj.old_ssh_port || obj.Port || 22) || 22,
      user: (obj.init_user || obj.User || 'root').trim(),
      password: obj.init_password || obj.Password || ''
    };
  } catch (_) {
    return { host: '', port: 22, user: 'root', password: '' };
  }
}

function mountVPSProbeAndReinstallUI() {
  const probeBar = $('vps-probe-bar');
  if (probeBar && !probeBar.innerHTML) {
    probeBar.innerHTML = `
      <div style="background:rgba(15,23,42,0.85);border:1px solid var(--border);border-radius:8px;padding:10px;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
          <span style="font-size:12px;font-weight:600;color:#93c5fd;">🩺 VPS 连通性与自带功能体检（自动识别已装组件、虚拟化及云镜像硬件门槛）</span>
          <button type="button" id="btn-vps-probe" class="btn btn-sm btn-primary">🔍 体检连通性与已装功能</button>
        </div>
        <div id="vps-probe-result" style="display:none;margin-top:8px;font-size:12px;"></div>
      </div>
    `;

    $('btn-vps-probe').addEventListener('click', async () => {
      const btn = $('btn-vps-probe');
      const resBox = $('vps-probe-result');
      const conn = getCurrentVPSConn();
      if (!conn.host) {
        resBox.style.display = 'block';
        resBox.innerHTML = `<div style="color:#fca5a5;">[FAIL] 请先在下方「VPS 公网 IP 地址」中填写目标服务器地址</div>`;
        return;
      }
      btn.disabled = true; btn.textContent = '⏳ 正在探测...';
      resBox.style.display = 'block';
      resBox.innerHTML = `<div class="muted">正在连接 ${conn.user}@${conn.host}:${conn.port} 并扫描系统环境（最多 12 秒）...</div>`;
      try {
        const res = await app().V10ProbeAndInspectVPS(conn.host, conn.port, conn.user, conn.password);
        if (!res.ok) {
          resBox.innerHTML = `<div style="color:#fca5a5;">[FAIL] ${res.error}</div>`;
          return;
        }
        const feats = res.features || [];
        const tips = res.recommendations || [];
        const chipsHtml = feats.map(f => {
          const ok = f.installed;
          const bg = ok ? 'rgba(34,197,94,0.14)' : 'rgba(148,163,184,0.12)';
          const bd = ok ? 'rgba(34,197,94,0.4)' : 'rgba(148,163,184,0.25)';
          const fg = ok ? '#86efac' : '#cbd5e1';
          return `<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:6px;background:${bg};border:1px solid ${bd};color:${fg};font-size:11px;">
            ${ok ? '✅' : '⬜'} <strong>${f.name}</strong>: ${f.status}
          </span>`;
        }).join('');

        const tipsHtml = tips.length > 0
          ? `<div style="margin-top:8px;padding:8px;border-radius:6px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);color:#fde68a;">
              ${tips.map(t => `<div>💡 ${t}</div>`).join('')}
            </div>`
          : '';

        resBox.innerHTML = `
          <div style="color:#86efac;font-weight:600;margin-bottom:6px;">
            [OK] SSH 连通正常（延迟 ${res.latency}） | ${res.os} | 内核 ${res.kernel} (${res.arch}) | 虚拟化: ${res.virt} | CPU ${res.cpu}核 | 内存 ${res.mem} | 磁盘 ${res.disk}
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">${chipsHtml}</div>
          ${tipsHtml}
        `;

        if ($('dd-engine') && res.recommendedEngine) {
          $('dd-engine').value = res.recommendedEngine;
          $('dd-engine').dispatchEvent(new Event('change'));
        }
      } catch (e) {
        resBox.innerHTML = `<div style="color:#fca5a5;">[FAIL] ${e}</div>`;
      } finally {
        btn.disabled = false; btn.textContent = '🔍 体检连通性与已装功能';
      }
    });
  }

  const ddBox = ensureContainerAfter('vps-console', 'vps-reinstall-card');
  if (ddBox && !ddBox.innerHTML) {
    ddBox.style.cssText = 'margin-top:14px;background:rgba(15,23,42,0.9);border:1px solid rgba(239,68,68,0.35);border-radius:10px;padding:12px;';
    ddBox.innerHTML = `
      <div style="margin-bottom:8px;">
        <div style="font-size:14px;font-weight:600;color:#fca5a5;">💿 一键重装纯净系统（云镜像 / 容器双引擎）</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;line-height:1.6;">
          • <strong>KVM / Xen / 虚拟机</strong>：使用 <code style="color:#93c5fd;">bin456789/reinstall</code> 写入官方 <strong>Cloud Image 云镜像</strong>（非传统网络安装），硬性要求 <strong>≥256MB 内存 + 1.5GB 磁盘</strong> 或 <strong>≥512MB 内存 + 1GB 磁盘</strong>。<br/>
          • <strong>OpenVZ / LXC 容器</strong>：不支持云镜像重装，自动切换为 <code style="color:#93c5fd;">LloydAsp/OsMutation</code> 原地替换容器系统。<br/>
          • <strong>独立服务器 / 物理 PC</strong>：脚本虽理论上支持，但若支持 <strong>IPMI 或 U 盘安装</strong>，强烈建议优先使用 IPMI / U 盘。
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(195px,1fr));gap:10px;margin-bottom:10px;">
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">重装引擎 / 架构路由</label>
          <select id="dd-engine" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;">
            <option value="auto">自动识别（KVM走云镜像 / LXC走OsMutation）</option>
            <option value="reinstall">bin456789/reinstall（云镜像 · KVM/独服）</option>
            <option value="osmutation">LloydAsp/OsMutation（OpenVZ / LXC 专用）</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">目标纯净系统（云镜像）</label>
          <select id="dd-os" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;">
            <option value="debian">Debian（推荐）</option>
            <option value="ubuntu">Ubuntu LTS</option>
            <option value="alpine">Alpine Linux（极简）</option>
            <option value="rocky">Rocky Linux</option>
            <option value="almalinux">AlmaLinux</option>
            <option value="centos">CentOS Stream</option>
            <option value="fedora">Fedora</option>
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">系统版本号</label>
          <input type="text" id="dd-ver" value="12" placeholder="如 12 / 24.04 / 3.20 / 9" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">重装后 Root 密码</label>
          <input type="password" id="dd-pass" placeholder="留空则沿用上方初始密码" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">重装后 SSH 端口</label>
          <input type="number" id="dd-port" placeholder="留空沿用当前端口(默认22)" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">脚本下载线路</label>
          <select id="dd-mirror" style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:#1e293b;color:#f8fafc;">
            <option value="github">GitHub 官方源（海外 VPS）</option>
            <option value="cn">CNB 国内加速源（大陆 VPS）</option>
          </select>
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
        <button type="button" id="btn-dd-preview" class="btn btn-sm">📜 预览重装命令</button>
        <button type="button" id="btn-dd-run" class="btn btn-sm" style="background:#dc2626;color:#fff;border-color:#ef4444;">🔥 SSH 一键执行重装</button>
      </div>
      <pre id="dd-console" style="margin:0;padding:10px;background:#020617;border:1px solid var(--border);border-radius:6px;font-size:12px;white-space:pre-wrap;color:#cbd5e1;">提示：复用上方「VPS 公网 IP / 初始用户名 / 初始密码」。执行前会自动校验内存/磁盘门槛及虚拟化架构。</pre>
    `;

    const verDefaults = {
      debian: '12', ubuntu: '24.04', alpine: '3.20',
      rocky: '9', almalinux: '9', centos: '9', fedora: '40'
    };
    $('dd-os').addEventListener('change', () => {
      $('dd-ver').value = verDefaults[$('dd-os').value] || '';
    });

    $('dd-engine').addEventListener('change', () => {
      const isOsm = $('dd-engine').value === 'osmutation';
      $('dd-os').disabled = isOsm;
      $('dd-ver').disabled = isOsm;
      $('dd-pass').disabled = isOsm;
      $('dd-port').disabled = isOsm;
      $('dd-mirror').disabled = isOsm;
    });

    const buildDDReq = () => {
      const conn = getCurrentVPSConn();
      return {
        host: conn.host,
        port: conn.port,
        user: conn.user,
        password: conn.password,
        engine: $('dd-engine').value,
        targetOS: $('dd-os').value,
        osVersion: $('dd-ver').value.trim(),
        newPassword: $('dd-pass').value,
        newSSHPort: Number($('dd-port').value) || 0,
        mirrorCN: $('dd-mirror').value === 'cn'
      };
    };

    $('btn-dd-preview').addEventListener('click', async () => {
      const res = await app().V10GenerateReinstallCommand(buildDDReq());
      $('dd-console').textContent = res.ok
        ? `=== 将执行的重装命令（引擎: ${res.engine}） ===\n${res.command}`
        : `[FAIL] ${res.message}`;
    });

    $('btn-dd-run').addEventListener('click', () => {
      const req = buildDDReq();
      if (!req.host) {
        $('dd-console').textContent = '[FAIL] 请先在上方填写「VPS 公网 IP 地址」与初始登录凭据';
        return;
      }
      const desc = req.engine === 'osmutation'
        ? `即将连接 ${req.host} 并下载 LloydAsp/OsMutation.sh 用于 OpenVZ/LXC 容器系统替换，确认继续？`
        : `即将连接 ${req.host} 校验内存/磁盘门槛后写入官方 Cloud Image（${req.targetOS.toUpperCase()} ${req.osVersion}）！所有现有数据将被清空；若为物理机且有 IPMI/U盘 建议优先使用 IPMI/U盘。确认继续？`;
      confirmDangerAction(
        '高危操作：确认执行系统重装',
        desc,
        async () => {
          $('dd-console').textContent = `>>> 正在连接 ${req.host} 进行硬件/架构前置校验并配置重装环境...`;
          try {
            $('dd-console').textContent = await app().V10ExecuteVPSReinstall(req);
          } catch (e) {
            $('dd-console').textContent = '[FAIL] ' + e;
          }
        }
      );
    });
  }
}

// --- 加密多主机资产簿 UI ---
function renderHostVaultBar(container, role, onApplyHost) {
  if (!container) return;
  const roleHosts = savedHostsCache.filter(h => !h.role || h.role === role);
  container.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;background:rgba(30,41,59,0.7);border:1px solid var(--border);border-radius:8px;">
      <span style="font-size:12px;font-weight:600;">🔐 加密主机簿：</span>
      <select class="vault-select" style="padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:#0f172a;color:#f8fafc;font-size:12px;">
        <option value="">-- 选择已保存主机 (${roleHosts.length}) --</option>
        ${roleHosts.map(h => `<option value="${h.id}">${h.name} (${h.user}@${h.host}:${h.port})</option>`).join('')}
      </select>
      <button type="button" class="btn btn-sm vault-save-btn">💾 保存当前主机</button>
      <button type="button" class="btn btn-sm vault-del-btn">🗑️ 删除选中</button>
    </div>
  `;

  const sel = container.querySelector('.vault-select');
  sel.addEventListener('change', () => {
    const found = savedHostsCache.find(x => x.id === sel.value);
    if (found && onApplyHost) onApplyHost(found);
  });

  container.querySelector('.vault-save-btn').addEventListener('click', async () => {
    if (!app()?.V10SaveHost) return;
    let host = '', port = '22', user = 'root', password = '';
    if (role === 'pve') {
      const raw = ($('pve-host')?.value || '').trim();
      const parts = raw.split(':');
      host = parts[0] || '';
      port = parts[1] || '22';
      user = ($('pve-user')?.value || 'root').trim();
      password = $('pve-pass')?.value || '';
    }
    if (!host) {
      try {
        const ta = $(role === 'pve' ? 'pve-cluster-json' : 'vps-sec-json');
        const obj = JSON.parse(ta?.value || '{}');
        if (obj.pve_ssh) {
          host = obj.pve_ssh.host || '';
          port = String(obj.pve_ssh.port || '22');
          user = obj.pve_ssh.user || 'root';
          password = obj.pve_ssh.password || '';
        } else {
          host = obj.server_ip || obj.Host || '';
          port = String(obj.old_ssh_port || obj.Port || '22');
          user = obj.init_user || obj.User || 'root';
          password = obj.init_password || obj.Password || '';
        }
      } catch (_) {}
    }
    if (!host) {
      alert('请先在上方或表单中填写主机 IP 地址');
      return;
    }
    const alias = prompt('请为该主机输入备注名称（加密存储于本地凭据库）：', `${role.toUpperCase()}-${host}`);
    if (alias === null) return;
    savedHostsCache = await app().V10SaveHost({ id: '', name: alias, role, host, port, user, password });
    refreshAllHostVaultBars();
  });

  container.querySelector('.vault-del-btn').addEventListener('click', async () => {
    if (!sel.value || !app()?.V10DeleteHost) return;
    savedHostsCache = await app().V10DeleteHost(sel.value);
    refreshAllHostVaultBars();
  });
}

function refreshAllHostVaultBars() {
  setupEnhancedFormPanel('pve-cluster-json', 'pve-enhanced-panel', 'pveJson', 'pve');
  setupEnhancedFormPanel('vps-sec-json', 'vps-enhanced-panel', 'vpsJson', 'vps');
}

// --- OpenWrt 逻辑 ---
function getActiveFeeds() {
  const feeds = new Set(['official']);
  document.querySelectorAll('#owrt-feeds-box input[type="checkbox"]').forEach(cb => {
    if (cb.checked) feeds.add(cb.value);
  });
  return feeds;
}

function getVisiblePlugins() {
  if (!catalog) return [];
  const activeFeeds = getActiveFeeds();
  const kw = ($('owrt-search')?.value || '').trim().toLowerCase();
  const onlySel = $('owrt-only-selected')?.checked;
  const seen = new Set();
  return catalog.plugins.filter(p => {
    if (!activeFeeds.has(p.feed)) return false;
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    if (onlySel && !selectedPlugins.has(p.id)) return false;
    if (kw && !p.id.toLowerCase().includes(kw) && !p.name.toLowerCase().includes(kw) && !p.desc.toLowerCase().includes(kw)) {
      return false;
    }
    return true;
  });
}

async function refreshConflictBanner() {
  const box = $('owrt-conflict-banner');
  if (!box || !app()?.V10CheckOpenWrtConflicts) return;
  try {
    const list = await app().V10CheckOpenWrtConflicts(collectFirmwareConfig());
    if (!list || list.length === 0) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    const hasErr = list.some(c => c.level === 'error');
    box.style.display = 'block';
    box.style.background = hasErr ? 'rgba(239,68,68,0.14)' : 'rgba(245,158,11,0.14)';
    box.style.border = hasErr ? '1px solid rgba(239,68,68,0.5)' : '1px solid rgba(245,158,11,0.5)';
    box.style.color = hasErr ? '#fca5a5' : '#fde68a';
    box.innerHTML = list.map(c =>
      `<div><strong>${c.level === 'error' ? '🔴' : '🟡'} ${c.title}：</strong>${c.message}</div>`
    ).join('');
  } catch (_) {}
}

function renderPlugins() {
  if (!catalog) return;
  const grid = $('owrt-plugin-grid');
  const activeFeeds = getActiveFeeds();
  const feedTotal = catalog.plugins.filter(p => activeFeeds.has(p.feed));
  const feedIds = new Set(feedTotal.map(p => p.id));
  for (const id of Array.from(selectedPlugins)) {
    if (!feedIds.has(id)) selectedPlugins.delete(id);
  }
  const visible = getVisiblePlugins();
  $('owrt-count-sel').textContent = selectedPlugins.size;
  $('owrt-count-all').textContent = feedTotal.length;

  grid.innerHTML = '';
  const frag = document.createDocumentFragment();
  visible.forEach(p => {
    const on = selectedPlugins.has(p.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'plugin-card' + (on ? ' active' : '');
    btn.innerHTML = `
      <div class="p-top"><span>${on ? '✅ ' : '⬜ '}${p.name}</span><span class="p-tag">${p.feed}</span></div>
      <div style="font-size:11px;color:#64748b;font-family:Consolas,monospace;margin:2px 0 4px;">${p.id}</div>
      <div class="p-desc">${p.desc}</div>
    `;
    btn.addEventListener('click', () => {
      if (selectedPlugins.has(p.id)) selectedPlugins.delete(p.id);
      else selectedPlugins.add(p.id);
      renderPlugins();
    });
    frag.appendChild(btn);
  });
  grid.appendChild(frag);
  refreshConflictBanner();
}

function getCustomFeedsList() {
  const raw = ($('owrt-custom-feeds')?.value || '').trim();
  if (!raw) return [];
  return raw.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
}

function collectFirmwareConfig() {
  return {
    target: $('owrt-target').value,
    branch: $('owrt-branch').value,
    lanIP: $('owrt-ip').value.trim() || '192.168.100.1',
    rootPassword: $('owrt-pass').value.trim(),
    theme: $('owrt-theme').value,
    gitMirror: $('owrt-mirror').value.trim(),
    feeds: Array.from(getActiveFeeds()),
    customFeeds: getCustomFeedsList(),
    plugins: Array.from(selectedPlugins)
  };
}

function applyFirmwareConfig(cfg) {
  if (!cfg) return;
  if (cfg.target) $('owrt-target').value = cfg.target;
  if (cfg.branch) $('owrt-branch').value = cfg.branch;
  if (cfg.theme) $('owrt-theme').value = cfg.theme;
  if (cfg.lanIP) $('owrt-ip').value = cfg.lanIP;
  $('owrt-pass').value = cfg.rootPassword || '';
  $('owrt-mirror').value = cfg.gitMirror || '';
  if ($('owrt-custom-feeds') && Array.isArray(cfg.customFeeds)) {
    $('owrt-custom-feeds').value = cfg.customFeeds.join(', ');
  }
  if (Array.isArray(cfg.feeds)) {
    document.querySelectorAll('#owrt-feeds-box input[type="checkbox"]').forEach(cb => {
      cb.checked = cfg.feeds.includes(cb.value);
    });
  }
  if (Array.isArray(cfg.plugins)) {
    selectedPlugins.clear();
    cfg.plugins.forEach(id => selectedPlugins.add(id));
  }
  renderPlugins();
}

function mountOpenWrtExtraControls() {
  const bar = ensureContainerAfter('owrt-feeds-box', 'owrt-extra-bar');
  if (bar && !bar.innerHTML) {
    bar.style.cssText = 'margin:8px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center;';
    bar.innerHTML = `
      <input type="text" id="owrt-custom-feeds" placeholder="自定义 src-git 源（如: src-git kenzo https://github.com/kenzok8/openwrt-packages，多条逗号分隔）" style="flex:1;min-width:260px;padding:6px 10px;border-radius:6px;border:1px solid var(--border);background:#0f172a;color:#f8fafc;font-size:12px;" />
      <button type="button" id="btn-owrt-export" class="btn btn-sm">📤 导出配置方案</button>
      <button type="button" id="btn-owrt-import" class="btn btn-sm">📥 导入配置方案</button>
      <input type="file" id="owrt-import-file" accept=".json" style="display:none;" />
    `;

    $('btn-owrt-export').addEventListener('click', () => {
      const cfg = collectFirmwareConfig();
      const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `openwrt-profile-${cfg.target.replace(/\//g, '-')}-${cfg.branch}.json`;
      a.click();
      URL.revokeObjectURL(url);
      appendLog('[OK] 已导出 OpenWrt 编译配置方案 JSON');
    });

    $('btn-owrt-import').addEventListener('click', () => $('owrt-import-file').click());
    $('owrt-import-file').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const cfg = JSON.parse(text);
        applyFirmwareConfig(cfg);
        appendLog(`[OK] 已导入方案 "${file.name}"（包含 ${cfg.plugins?.length || 0} 个插件）`);
      } catch (err) {
        appendLog('[FAIL] 导入配置方案失败: ' + err.message);
      } finally {
        e.target.value = '';
      }
    });
  }

  const cloudBar = ensureContainerAfter('btn-gh-push', 'gh-cloud-bar');
  if (cloudBar && !cloudBar.innerHTML) {
    cloudBar.style.cssText = 'display:inline-flex;flex-wrap:wrap;gap:8px;align-items:center;margin-left:8px;';
    cloudBar.innerHTML = `<button type="button" id="btn-gh-status" class="btn btn-sm">📡 查询云编译进度</button>`;

    const runsBox = ensureContainerAfter('gh-cloud-bar', 'gh-runs-box');
    if (runsBox) {
      runsBox.style.cssText = 'display:none;width:100%;margin-top:8px;padding:10px;background:#0f172a;border:1px solid var(--border);border-radius:8px;font-size:12px;';
    }

    $('btn-gh-status').addEventListener('click', async () => {
      const btn = $('btn-gh-status');
      const box = $('gh-runs-box');
      btn.disabled = true; btn.textContent = '⏳ 查询中...';
      try {
        const repo = $('gh-repo').value.trim();
        const token = $('gh-token').value.trim();
        const res = await app().V10GetGitHubWorkflowRuns(repo, token);
        box.style.display = 'block';
        if (!res.ok) {
          box.innerHTML = `<div style="color:#fca5a5;">[FAIL] ${res.message}</div>`;
          return;
        }
        const runs = res.runs || [];
        const arts = res.artifacts || [];
        let html = `<div style="font-weight:600;margin-bottom:6px;">☁️ 最近 GitHub Actions 编译记录 (${repo})</div>`;
        if (runs.length === 0) {
          html += `<div class="muted">暂无工作流运行记录</div>`;
        } else {
          html += runs.map(r => {
            const icon = r.status !== 'completed' ? '🟡' : (r.conclusion === 'success' ? '🟢' : '🔴');
            return `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid rgba(148,163,184,0.12);">
              <span>${icon} <strong>${r.name}</strong> (${r.headBranch}) — ${r.status}/${r.conclusion || 'running'}</span>
              <a href="#" data-url="${r.htmlUrl}" class="gh-open-link" style="color:#38bdf8;">查看日志 ↗</a>
            </div>`;
          }).join('');
        }
        if (arts.length > 0) {
          html += `<div style="margin-top:8px;font-weight:600;color:#86efac;">📦 最新已完成固件产物（点击直达下载页）：</div>`;
          html += arts.map(a => {
            const mb = (a.sizeInBytes / 1024 / 1024).toFixed(1);
            return `<div style="margin-top:4px;"><a href="#" data-url="${a.downloadUrl}" class="gh-open-link" style="color:#4ade80;">⬇️ ${a.name} (${mb} MB)</a></div>`;
          }).join('');
        }
        box.innerHTML = html;
        box.querySelectorAll('.gh-open-link').forEach(link => {
          link.addEventListener('click', (ev) => {
            ev.preventDefault();
            const u = link.dataset.url;
            if (window.runtime?.BrowserOpenURL) window.runtime.BrowserOpenURL(u);
            else window.open(u, '_blank');
          });
        });
      } finally {
        btn.disabled = false; btn.textContent = '📡 查询云编译进度';
      }
    });
  }
}

function mountSysInitPresets() {
  const bar = ensureContainerBefore('hw-cards', 'sysinit-preset-bar');
  if (!bar || bar.innerHTML) return;
  bar.style.cssText = 'margin:8px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center;';
  bar.innerHTML = `
    <span style="font-size:12px;font-weight:600;">⚡ 装机一键套餐：</span>
    <button type="button" id="btn-preset-full-check" class="btn btn-sm">🩺 全套硬件+环境+镜像体检</button>
    <button type="button" id="btn-preset-dev-kit" class="btn btn-sm">🧰 装机运行库 + 安全补丁连装</button>
  `;

  $('btn-preset-full-check').addEventListener('click', async () => {
    $('sysinit-console').textContent = '>>> [套餐] 正在依次执行硬件扫描、环境预检与镜像源测速...\n';
    try {
      const hw = await app().V10ScanHardware();
      renderHardwareCards(hw);
      const pre = await app().V10RunPreflight();
      const mirror = await app().V10BenchmarkMirrors();
      $('sysinit-console').textContent = JSON.stringify({ hardware: hw, preflight: pre, bestMirror: mirror }, null, 2);
    } catch (e) {
      $('sysinit-console').textContent += '\n[FAIL] ' + e;
    }
  });

  $('btn-preset-dev-kit').addEventListener('click', async () => {
    $('sysinit-console').textContent = '>>> [套餐] 正在安装系统运行库与安全更新补丁...\n';
    try {
      const r1 = await app().V10InstallRuntimes();
      $('sysinit-console').textContent += r1 + '\n';
      const r2 = await app().V10InstallPatches(true);
      $('sysinit-console').textContent += r2 + '\n';
    } catch (e) {
      $('sysinit-console').textContent += '\n[FAIL] ' + e;
    }
  });
}

async function initV10() {
  if (!app()) return;
  window.runtime?.EventsOn?.('v10:log', (line) => appendLog(line));

  mountOpenWrtExtraControls();
  mountSysInitPresets();

  catalog = await app().V10GetOpenWrtCatalog();
  const saved = await app().V10LoadConfig();
  const tpls = await app().V10GetStructTemplates();
  const prefs = loadLocalPrefs();

  if (app().V10ListHosts) {
    try { savedHostsCache = (await app().V10ListHosts()) || []; } catch (_) {}
  }

  $('pve-cluster-json').value = prefs.pveJson || JSON.stringify(tpls.pve, null, 2);
  $('vps-sec-json').value = prefs.vpsJson || JSON.stringify(tpls.vps, null, 2);
  if (prefs.ghRepo) $('gh-repo').value = prefs.ghRepo;

  if (app().V10LoadSecret) {
    const savedTok = await app().V10LoadSecret('ghToken');
    if (savedTok) $('gh-token').value = savedTok;
  }

  $('owrt-target').innerHTML = catalog.targets.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
  $('owrt-branch').innerHTML = catalog.branches.map(b => `<option value="${b.id}">${b.name}</option>`).join('');
  $('owrt-theme').innerHTML = catalog.themes.map(t => `<option value="${t.id}">${t.name}</option>`).join('');

  const feedsBox = $('owrt-feeds-box');
  feedsBox.innerHTML = '<span style="font-weight:600;">第三方插件源：</span>' + catalog.feeds.map(f => {
    const checked = saved?.openwrt?.feeds?.length
      ? saved.openwrt.feeds.includes(f.id)
      : f.id === 'kenzok8';
    return `<label><input type="checkbox" value="${f.id}" ${checked ? 'checked' : ''} /> ${f.name}</label>`;
  }).join('');
  feedsBox.querySelectorAll('input').forEach(cb => cb.addEventListener('change', renderPlugins));

  if (saved?.openwrt) {
    applyFirmwareConfig(saved.openwrt);
  } else {
    $('owrt-ip').value = '192.168.100.1';
    catalog.plugins.filter(p => p.defaultOn && p.feed !== 'istore').forEach(p => selectedPlugins.add(p.id));
    renderPlugins();
  }

  if (saved?.pveHost) $('pve-host').value = saved.pveHost;
  if (saved?.pveUser) $('pve-user').value = saved.pveUser;

  refreshAllHostVaultBars();
}

// --- Tab 1: 系统初始化事件 ---
function renderHardwareCards(hw) {
  const box = $('hw-cards');
  if (!box || !hw || typeof hw !== 'object') return;
  const entries = Object.entries(hw).filter(([_, v]) => v !== '' && v !== null && v !== undefined);
  if (entries.length === 0) { box.innerHTML = ''; return; }
  box.innerHTML = entries.slice(0, 6).map(([k, v]) => {
    const valStr = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return `<div style="background:#0f172a;border:1px solid var(--border);border-radius:8px;padding:10px;">
      <div style="font-size:11px;color:var(--muted);">${k}</div>
      <div style="font-size:13px;font-weight:600;margin-top:4px;word-break:break-all;">${valStr}</div>
    </div>`;
  }).join('');
}

$('btn-scan-hw').addEventListener('click', async () => {
  $('sysinit-console').textContent = '正在扫描本机硬件信息...';
  try {
    const hw = await app().V10ScanHardware();
    renderHardwareCards(hw);
    $('sysinit-console').textContent = JSON.stringify(hw, null, 2);
  } catch (e) { $('sysinit-console').textContent = '[FAIL] ' + e; }
});

$('btn-preflight').addEventListener('click', async () => {
  $('sysinit-console').textContent = '正在执行环境预检...';
  const res = await app().V10RunPreflight();
  $('sysinit-console').textContent = JSON.stringify(res, null, 2);
});

$('btn-scan-patches').addEventListener('click', async () => {
  $('sysinit-console').textContent = '正在扫描系统可用补丁...';
  try {
    const list = await app().V10ScanPatches();
    $('sysinit-console').textContent = JSON.stringify(list, null, 2);
  } catch (e) { $('sysinit-console').textContent = '[FAIL] ' + e; }
});

$('btn-install-patches').addEventListener('click', async () => {
  $('sysinit-console').textContent = '正在安装安全补丁（请稍候）...';
  $('sysinit-console').textContent = await app().V10InstallPatches(true);
});

$('btn-install-runtimes').addEventListener('click', async () => {
  $('sysinit-console').textContent = '正在安装系统运行库...';
  $('sysinit-console').textContent = await app().V10InstallRuntimes();
});

$('btn-bench-mirrors').addEventListener('click', async () => {
  $('sysinit-console').textContent = '正在测速最优镜像节点...';
  const best = await app().V10BenchmarkMirrors();
  $('sysinit-console').textContent = '最优镜像节点:\n' + JSON.stringify(best, null, 2);
});

$('btn-search-soft').addEventListener('click', async () => {
  const kw = $('soft-keyword').value.trim();
  if (!kw) return;
  $('soft-console').textContent = '正在搜索 ' + kw + ' ...';
  try {
    $('soft-console').textContent = await app().V10SearchSoftware(kw);
  } catch (e) { $('soft-console').textContent = '[FAIL] ' + e; }
});

// --- Tab 2: OpenWrt 事件 ---
$('owrt-search').addEventListener('input', renderPlugins);
$('owrt-only-selected').addEventListener('change', renderPlugins);
$('owrt-branch').addEventListener('change', refreshConflictBanner);

async function runFeedSync(allowPrompt) {
  const btn = $('btn-sync-feeds');
  btn.disabled = true; btn.textContent = '⏳ 同步中...';
  appendLog('>>> 正在同步官方/KenzoK8/iStore 全量插件索引...');
  try {
    const token = ($('gh-token')?.value || '').trim();
    if (app().V10SaveSecret) await app().V10SaveSecret('ghToken', token);
    const res = await app().V10SyncOpenWrtFeeds(token);
    if (res.ok && res.plugins) {
      catalog.plugins = res.plugins;
      renderPlugins();
      appendLog('[OK] ' + res.message);
    } else {
      appendLog('[FAIL] 同步失败: ' + (res.message || '未知错误'));
    }
    if (res.rateLimited && allowPrompt) {
      $('modal-gh-token').value = token;
      $('token-modal').style.display = 'flex';
    }
  } catch (e) {
    appendLog('[FAIL] 前端调用异常: ' + String(e));
  } finally {
    btn.disabled = false; btn.textContent = '🔄 同步全量插件库';
  }
}

$('btn-sync-feeds').addEventListener('click', () => runFeedSync(true));
$('btn-i18n-fill')?.addEventListener('click', async () => {
  const btn = $('btn-i18n-fill');
  btn.disabled = true; btn.textContent = '⏳ 补全中...';
  appendLog('>>> 正在自动补全缺失插件的中文名与说明...');
  try {
    const res = await app().V10TranslateMissingPlugins();
    if (res.ok && res.plugins) {
      catalog.plugins = res.plugins;
      renderPlugins();
      appendLog('[OK] ' + res.message);
    } else {
      appendLog('[FAIL] 补全失败: ' + (res.message || '未知错误'));
    }
  } catch (e) {
    appendLog('[FAIL] ' + String(e));
  } finally {
    btn.disabled = false; btn.textContent = '🌐 补全缺失中文';
  }
});

$('btn-modal-cancel').addEventListener('click', () => { $('token-modal').style.display = 'none'; });
$('btn-open-gh-token')?.addEventListener('click', () => {
  const url = 'https://github.com/settings/tokens/new?description=SysInitPro-v10';
  if (window.runtime?.BrowserOpenURL) window.runtime.BrowserOpenURL(url);
  else window.open(url, '_blank');
});
$('btn-modal-retry').addEventListener('click', async () => {
  const t = $('modal-gh-token').value.trim();
  if (!t) { $('modal-gh-token').focus(); return; }
  $('gh-token').value = t;
  if (app().V10SaveSecret) await app().V10SaveSecret('ghToken', t);
  $('token-modal').style.display = 'none';
  runFeedSync(false);
});

$('btn-gh-push').addEventListener('click', async () => {
  const btn = $('btn-gh-push'); btn.disabled = true;
  const repo = $('gh-repo').value.trim();
  const token = $('gh-token').value.trim();
  saveLocalPrefs({ ghRepo: repo });
  if (app().V10SaveSecret) await app().V10SaveSecret('ghToken', token);
  appendLog('>>> 正在推送编译配置至 GitHub Actions...');
  try {
    appendLog(await app().V10PushOpenWrtGitHub(repo, token, collectFirmwareConfig()));
  } finally { btn.disabled = false; }
});

$('btn-owrt-all').addEventListener('click', () => { getVisiblePlugins().forEach(p => selectedPlugins.add(p.id)); renderPlugins(); });
$('btn-owrt-clear').addEventListener('click', () => { selectedPlugins.clear(); renderPlugins(); });

$('btn-owrt-save').addEventListener('click', async () => {
  saveLocalPrefs({
    ghRepo: $('gh-repo').value.trim(),
    pveJson: $('pve-cluster-json').value,
    vpsJson: $('vps-sec-json').value
  });
  if (app().V10SaveSecret) await app().V10SaveSecret('ghToken', $('gh-token').value.trim());
  await app().V10SaveConfig({
    openwrt: collectFirmwareConfig(),
    pveHost: $('pve-host').value.trim(),
    pveUser: $('pve-user').value.trim() || 'root'
  });
  appendLog('[OK] 当前配置已保存到本地（Token 与主机凭据已加密存储）');
});

$('btn-owrt-preview').addEventListener('click', async () => {
  const bundle = await app().V10PreviewOpenWrtBundle(collectFirmwareConfig());
  $('preview-card').style.display = 'block';
  $('preview-console').textContent = `=== diy-part1.sh ===\n${bundle.diyPart1}\n=== diy-part2.sh ===\n${bundle.diyPart2}\n=== diff.config ===\n${bundle.dotConfig}`;
});

$('btn-close-preview').addEventListener('click', () => { $('preview-card').style.display = 'none'; });
$('btn-clear-log').addEventListener('click', () => { $('v10-log-console').textContent = ''; });

$('btn-owrt-build').addEventListener('click', async () => {
  const cfg = collectFirmwareConfig();
  await app().V10SaveConfig({ openwrt: cfg, pveHost: $('pve-host').value.trim(), pveUser: $('pve-user').value.trim() || 'root' });
  $('v10-log-console').textContent = '>>> 正在初始化编译引擎...\n';
  setTaskUI('running', '编译中...');
  try {
    const res = await app().V10StartOpenWrtBuild(cfg);
    appendLog(res);
    setTaskUI(res.startsWith('[OK]') ? 'success' : 'failed', res.startsWith('[OK]') ? '完成' : '失败');
  } catch (e) { appendLog('[FAIL] ' + String(e)); setTaskUI('failed', '异常'); }
});

$('btn-owrt-cancel').addEventListener('click', async () => {
  if (await app().V10CancelTask()) { appendLog('⚠️ 已发送中止信号...'); setTaskUI('canceled', '已中止'); }
});

// --- Tab 3: PVE 体检与编排事件 ---
$('btn-pve-probe').addEventListener('click', async () => {
  const btn = $('btn-pve-probe'); btn.disabled = true;
  $('pve-result').textContent = '正在连接并探测主机状态（最多 10 秒）...';
  try {
    const res = await app().V10ProbePVE($('pve-host').value, $('pve-user').value, $('pve-pass').value);
    $('pve-result').textContent = res.ok ? `[OK] 连接成功（耗时 ${res.latency}）\n${res.summary}` : `[FAIL] ${res.error}`;
  } finally { btn.disabled = false; }
});

$('btn-pve-fill-from-ssh')?.addEventListener('click', () => {
  try {
    const cur = JSON.parse($('pve-cluster-json').value || '{}');
    const rawHost = $('pve-host').value.trim();
    const parts = rawHost.split(':');
    if (cur.pve_ssh && typeof cur.pve_ssh === 'object') {
      cur.pve_ssh.host = parts[0] || cur.pve_ssh.host || '';
      if (parts[1] && Number(parts[1]) > 0) cur.pve_ssh.port = parts[1];
      cur.pve_ssh.user = $('pve-user').value.trim() || cur.pve_ssh.user || 'root';
      if ($('pve-pass').value) cur.pve_ssh.password = $('pve-pass').value;
    }
    $('pve-cluster-json').value = JSON.stringify(cur, null, 2);
    saveLocalPrefs({ pveJson: $('pve-cluster-json').value });
    renderVisualFormFromTextarea($('pve-enhanced-panel-fields'), $('pve-cluster-json'), 'pveJson');
    $('pve-orch-console').textContent = '[OK] 已将上方 SSH 连接信息同步至 PVE 宿主机 SSH 卡片';
  } catch (e) { $('pve-orch-console').textContent = '[FAIL] ' + e; }
});

async function runPVEAction(fn, label) {
  $('pve-orch-console').textContent = `正在执行 ${label}...`;
  try {
    const cfg = JSON.parse($('pve-cluster-json').value);
    saveLocalPrefs({ pveJson: $('pve-cluster-json').value });
    $('pve-orch-console').textContent = await fn(cfg);
  } catch (e) { $('pve-orch-console').textContent = '[FAIL] ' + e; }
}

$('btn-pve-upgrade-host').addEventListener('click', () => confirmDangerAction(
  '确认升级 PVE 宿主机',
  '即将对目标 PVE 宿主机执行系统升级（可能触发内核更新），请确认已备份关键虚拟机。',
  () => runPVEAction(c => app().V10UpgradePVEHost(c), '升级 PVE 宿主机')
));
$('btn-pve-boot-order').addEventListener('click', () => runPVEAction(c => app().V10ConfigurePVEBootOrder(c), '配置 VM 启动顺序'));
$('btn-pve-upgrade-vms').addEventListener('click', () => confirmDangerAction(
  '确认安全升级虚拟机',
  '即将按配置对集群内虚拟机执行批量更新，请确认业务窗口允许短暂重启。',
  () => runPVEAction(c => app().V10SafeUpgradePVEVMs(c), '安全升级虚拟机')
));

// --- Tab 4: Sing-box 与 VPS 安全事件 ---
$('btn-sb-parse').addEventListener('click', async () => {
  const uri = $('sb-uri').value.trim();
  if (!uri) return;
  $('sb-console').textContent = '正在解析节点并生成 Sing-box JSON...';
  try {
    const parsed = await app().V10ParseSingboxURI(uri);
    const jsonStr = await app().V10GenerateSingboxJSON(parsed);
    $('sb-console').textContent = jsonStr;
  } catch (e) { $('sb-console').textContent = '[FAIL] ' + e; }
});

$('btn-sb-copy')?.addEventListener('click', async () => {
  const txt = $('sb-console').textContent;
  if (!txt || txt.startsWith('等待')) return;
  try {
    await navigator.clipboard.writeText(txt);
    $('sb-console').textContent = txt + '\n\n[OK] 已复制到剪贴板';
  } catch (_) {}
});

$('btn-vps-gen').addEventListener('click', async () => {
  try {
    const cfg = JSON.parse($('vps-sec-json').value);
    saveLocalPrefs({ vpsJson: $('vps-sec-json').value });
    $('vps-console').textContent = await app().V10GenerateVPSSecurity(cfg);
  } catch (e) { $('vps-console').textContent = '[FAIL] ' + e; }
});

$('btn-vps-run').addEventListener('click', () => confirmDangerAction(
  '确认执行 VPS SSH 安全加固',
  '即将修改远程 VPS 的 SSH 端口/认证策略与防火墙规则，请确认已保留备用登录通道。',
  async () => {
    $('vps-console').textContent = '正在通过 SSH 执行 VPS 安全加固...';
    try {
      const cfg = JSON.parse($('vps-sec-json').value);
      saveLocalPrefs({ vpsJson: $('vps-sec-json').value });
      $('vps-console').textContent = await app().V10RunVPSSSHProvision(cfg);
    } catch (e) { $('vps-console').textContent = '[FAIL] ' + e; }
  }
));

// --- Tab 5: 完整性校验 ---
$('btn-check-integrity').addEventListener('click', async () => {
  $('integrity-console').textContent = '正在核验...';
  $('integrity-console').textContent = await app().CheckCodeIntegrity();
});

$('btn-refresh-manifest').addEventListener('click', async () => {
  $('integrity-console').textContent = '正在刷新清单...';
  $('integrity-console').textContent = await app().RefreshCodeManifest();
});

window.addEventListener('DOMContentLoaded', initV10);