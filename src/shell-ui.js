(() => {
  if (window.__dshShellMounted) return;
  window.__dshShellMounted = true;

  const HARNESS_HOSTS = ['127.0.0.1:3080', 'localhost:3080'];
  const HARNESS_URL = 'http://127.0.0.1:3080';
  const CHAT_URL = 'https://chat.deepseek.com';

  const STATUS_LABELS = { starting: '正在启动', ready: '运行中', failed: '启动失败' };

  const ICON_SWITCH =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>';
  const ICON_BOT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 4v4"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/><path d="M8 21v1M16 21v1"/></svg>';
  const ICON_CHAT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  const ICON_SETTINGS =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const ICON_BACK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>';
  const ICON_IMAGE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
  const ICON_UPLOAD =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>';

  let status = 'starting';
  let statusMsg = '';

  const host = location.host;
  const currentMode = HARNESS_HOSTS.includes(host) ? 'harness' : 'chat';

  // Theme state persisted in app_data via Rust commands
  let themeConfig = { name: '默认', background: null, customCss: '', vars: {} };

  const TAURI = typeof window !== 'undefined' && window.__TAURI__;
  function getInvoke() {
    if (!TAURI) return null;
    if (typeof TAURI.invoke === 'function') return (cmd, args) => TAURI.invoke(cmd, args);
    if (TAURI.core && typeof TAURI.core.invoke === 'function') return (cmd, args) => TAURI.core.invoke(cmd, args);
    if (TAURI.tauri && typeof TAURI.tauri.invoke === 'function') return (cmd, args) => TAURI.tauri.invoke(cmd, args);
    return null;
  }
  const rawInvoke = getInvoke();
  const invoke = (cmd, args) => {
    if (!rawInvoke) {
      const err = new Error('Tauri invoke 不可用（window.__TAURI__ 未加载）');
      console.error('[dsh-shell]', err);
      return Promise.reject(err);
    }
    return rawInvoke(cmd, args);
  };

  function logError(label, err) {
    console.error(`[dsh-shell] ${label}:`, err);
  }

  function showError(msg) {
    if (TAURI && TAURI.dialog && TAURI.dialog.message) {
      TAURI.dialog.message(msg, '提示');
    } else if (typeof window !== 'undefined' && window.alert) {
      window.alert(msg);
    } else {
      console.error('[dsh-shell] ' + msg);
    }
  }

  async function loadThemeConfig() {
    if (!invoke) return;
    try {
      const text = await invoke('load-theme-config');
      if (text) {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') {
          themeConfig = { ...themeConfig, ...parsed };
        }
      }
    } catch (e) {
      logError('load theme config', e);
    }
  }

  async function saveThemeConfig(config) {
    themeConfig = { ...themeConfig, ...config };
    if (!invoke) return;
    try {
      await invoke('save-theme-config', { config: JSON.stringify(themeConfig) });
    } catch (e) {
      logError('save theme config', e);
      throw e;
    }
  }

  function applyThemeStyle() {
    const styleId = 'dsh-theme-style';
    let style = document.getElementById(styleId);
    if (!style) {
      style = document.createElement('style');
      style.id = styleId;
      if (document.head) document.head.appendChild(style);
      else document.documentElement.appendChild(style);
    }

    let css = '';
    const cfg = themeConfig || {};

    if (cfg.vars && Object.keys(cfg.vars).length) {
      css += ':root { ';
      for (const [k, v] of Object.entries(cfg.vars)) {
        css += `${k}: ${v}; `;
      }
      css += '}\n';
    }

    if (cfg.background) {
      css += `
        html, body {
          background-image: url("${cfg.background}") !important;
          background-size: cover !important;
          background-position: center center !important;
          background-attachment: fixed !important;
          background-repeat: no-repeat !important;
        }
        /* Make common DeepSeek chat wrappers transparent so the background shows through */
        body > div:first-of-type,
        #root,
        #app,
        .main-layout,
        [class*="layout"],
        [class*="background"] {
          background: transparent !important;
        }
      `;
    }

    if (cfg.customCss) {
      css += '\n' + cfg.customCss;
    }

    style.textContent = css;
  }

  async function importThemeFile() {
    if (!invoke) {
      showError('当前环境不支持文件选择，请在 Tauri 桌面端使用。');
      return;
    }
    try {
      const text = await invoke('pick-theme-file');
      const imported = JSON.parse(text);
      if (!imported || typeof imported !== 'object') throw new Error('无效的主题文件');

      await saveThemeConfig({
        name: imported.name || '导入主题',
        vars: imported.vars || {},
        customCss: imported.customCss || '',
        background: imported.background || null,
      });
      applyThemeStyle();
      renderThemePreview();
    } catch (e) {
      logError('import theme', e);
      showError('导入主题失败：' + (e && e.message ? e.message : e));
    }
  }

  async function pickBackgroundImage() {
    if (!invoke) {
      showError('当前环境不支持文件选择，请在 Tauri 桌面端使用。');
      return;
    }
    try {
      const dataUrl = await invoke('pick-background-image');
      await saveThemeConfig({ background: dataUrl });
      applyThemeStyle();
      renderThemePreview();
    } catch (e) {
      logError('pick background', e);
      showError('设置背景失败：' + (e && e.message ? e.message : e));
    }
  }

  async function clearBackground() {
    await saveThemeConfig({ background: null });
    applyThemeStyle();
    renderThemePreview();
  }

  // Quick presets: default (clear), dark glass, light glass
  async function applyPreset(name) {
    if (name === 'default') {
      themeConfig = { name: '默认', background: null, customCss: '', vars: {} };
    } else if (name === 'dark-glass') {
      themeConfig = {
        name: '暗色玻璃',
        background: null,
        customCss: 'html, body { background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%) !important; }',
        vars: {},
      };
    } else if (name === 'light-glass') {
      themeConfig = {
        name: '浅色玻璃',
        background: null,
        customCss: 'html, body { background: linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%) !important; }',
        vars: {},
      };
    }
    await saveThemeConfig(themeConfig);
    applyThemeStyle();
    renderThemePreview();
  }

  const root = document.createElement('div');
  root.id = 'dsh-shell-root';
  const shadow = root.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
      #btn {
        position: fixed; top: 64px; right: 12px; z-index: 2147483647;
        width: 40px; height: 40px; border-radius: 50%; border: none; cursor: pointer;
        background: rgba(20, 20, 20, 0.55); color: #fff;
        display: flex; align-items: center; justify-content: center;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
        transition: background 0.15s;
      }
      #btn:hover { background: rgba(20, 20, 20, 0.8); }
      #btn svg { width: 20px; height: 20px; }
      #backdrop {
        position: fixed; inset: 0; z-index: 2147483646; background: rgba(0, 0, 0, 0.25);
        opacity: 0; pointer-events: none; transition: opacity 0.2s;
      }
      #backdrop.show { opacity: 1; pointer-events: auto; }
      #drawer {
        position: fixed; top: 0; right: 0; height: 100%; width: 300px; z-index: 2147483647;
        background: transparent; color: #fff;
        transform: translateX(100%); transition: transform 0.2s ease;
        padding: 20px 16px; display: flex; flex-direction: column; gap: 8px;
        border-left: 1px solid rgba(255, 255, 255, 0.22);
        box-shadow: -10px 0 50px rgba(0, 0, 0, 0.32);
      }
      #drawer.show { transform: translateX(0); }
      #title { font-size: 15px; font-weight: 600; margin: 0 0 12px; }
      .section { flex: 1; display: flex; flex-direction: column; gap: 8px; overflow: hidden; }
      .item {
        display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 10px;
        cursor: pointer; border: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(255, 255, 255, 0.06);
        color: #fff; text-align: left;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
        transition: background 0.15s, border-color 0.15s, transform 0.12s;
      }
      .item:hover { background: rgba(255, 255, 255, 0.12); border-color: rgba(255, 255, 255, 0.18); transform: translateY(-1px); }
      .item.active { background: rgba(77, 144, 254, 0.22); border-color: rgba(77, 144, 254, 0.6); box-shadow: 0 4px 14px rgba(77, 144, 254, 0.25); }
      .item .icon {
        width: 36px; height: 36px; border-radius: 8px; flex-shrink: 0;
        display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.12);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.15);
      }
      .item .icon svg { width: 20px; height: 20px; }
      .item .meta { flex: 1; min-width: 0; }
      .item .name { font-size: 14px; font-weight: 500; display: block; }
      .item .sub { font-size: 12px; color: rgba(255, 255, 255, 0.55); margin-top: 2px; display: block; }
      .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
      .dot.ready { background: #34c759; }
      .dot.starting { background: #ffcc00; }
      .dot.failed { background: #ff3b30; }

      /* Footer with settings button */
      .drawer-footer {
        margin-top: auto;
        display: flex;
        justify-content: flex-end;
        padding-top: 8px;
      }
      #settings-btn {
        width: 40px; height: 40px; border-radius: 50%; border: none; cursor: pointer;
        background: rgba(255, 255, 255, 0.08); color: #fff;
        display: flex; align-items: center; justify-content: center;
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
        transition: background 0.15s, transform 0.12s;
      }
      #settings-btn:hover { background: rgba(255, 255, 255, 0.16); transform: translateY(-1px); }
      #settings-btn svg { width: 20px; height: 20px; }

      /* Settings panel inside drawer */
      .settings-header {
        display: flex; align-items: center; gap: 8px; margin-bottom: 12px;
      }
      .settings-header button {
        width: 28px; height: 28px; border-radius: 50%; border: none; cursor: pointer;
        background: rgba(255, 255, 255, 0.08); color: #fff; display: flex; align-items: center; justify-content: center;
      }
      .settings-header button:hover { background: rgba(255, 255, 255, 0.16); }
      .settings-header button svg { width: 16px; height: 16px; }
      .settings-header h2 { font-size: 15px; font-weight: 600; margin: 0; flex: 1; }

      .settings-scroll { flex: 1; overflow-y: auto; padding-right: 4px; }
      .card {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        padding: 14px;
        margin-bottom: 12px;
      }
      .card-title { font-size: 13px; font-weight: 600; color: #fff; margin: 0 0 12px; }
      .theme-preview {
        width: 100%; height: 80px; border-radius: 10px;
        background: rgba(255, 255, 255, 0.08);
        background-size: cover; background-position: center;
        border: 1px dashed rgba(255, 255, 255, 0.25);
        margin-bottom: 12px;
        display: flex; align-items: center; justify-content: center;
        font-size: 12px; color: rgba(255, 255, 255, 0.55);
      }
      .row { display: flex; gap: 8px; }
      .btn-secondary {
        flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px;
        padding: 10px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.08); color: #fff; cursor: pointer; font-size: 13px;
        transition: background 0.15s;
      }
      .btn-secondary:hover { background: rgba(255, 255, 255, 0.14); }
      .btn-secondary svg { width: 16px; height: 16px; }
      .presets { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
      .preset {
        padding: 6px 10px; border-radius: 20px; border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.06); color: #fff; cursor: pointer; font-size: 12px;
        transition: background 0.15s;
      }
      .preset:hover { background: rgba(255, 255, 255, 0.14); }
      .hidden { display: none !important; }
    </style>
    <button id="btn" title="切换模式" aria-label="切换模式">${ICON_SWITCH}</button>
    <div id="backdrop"></div>
    <aside id="drawer" role="dialog" aria-label="模式切换与设置">
      <div id="mode-view" class="section">
        <h2 id="title">模式切换</h2>
        <button class="item" data-mode="harness">
          <span class="icon">${ICON_BOT}</span>
          <span class="meta">
            <span class="name">Harness 模式</span>
            <span class="sub"><span class="dot"></span><span class="status-text"></span></span>
          </span>
        </button>
        <button class="item" data-mode="chat">
          <span class="icon">${ICON_CHAT}</span>
          <span class="meta">
            <span class="name">网页对话模式</span>
            <span class="sub">chat.deepseek.com</span>
          </span>
        </button>
        <div class="drawer-footer">
          <button id="settings-btn" title="设置" aria-label="设置">${ICON_SETTINGS}</button>
        </div>
      </div>
      <div id="settings-view" class="section hidden">
        <div class="settings-header">
          <button id="back-btn" title="返回" aria-label="返回">${ICON_BACK}</button>
          <h2>设置</h2>
        </div>
        <div class="settings-scroll">
          <div class="card">
            <h3 class="card-title">主题</h3>
            <div id="theme-preview" class="theme-preview">当前无背景</div>
            <div class="row">
              <button id="import-theme-btn" class="btn-secondary">${ICON_UPLOAD}<span>导入主题</span></button>
              <button id="bg-image-btn" class="btn-secondary">${ICON_IMAGE}<span>图片背景</span></button>
            </div>
            <div class="presets">
              <button class="preset" data-preset="default">默认</button>
              <button class="preset" data-preset="dark-glass">暗色玻璃</button>
              <button class="preset" data-preset="light-glass">浅色玻璃</button>
              <button class="preset" id="clear-bg-btn">清除背景</button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  `;

  const btn = shadow.getElementById('btn');
  const backdrop = shadow.getElementById('backdrop');
  const drawer = shadow.getElementById('drawer');
  const modeView = shadow.getElementById('mode-view');
  const settingsView = shadow.getElementById('settings-view');
  const settingsBtn = shadow.getElementById('settings-btn');
  const backBtn = shadow.getElementById('back-btn');
  const themePreview = shadow.getElementById('theme-preview');
  const importThemeBtn = shadow.getElementById('import-theme-btn');
  const bgImageBtn = shadow.getElementById('bg-image-btn');
  const clearBgBtn = shadow.getElementById('clear-bg-btn');

  const statusDot = shadow.querySelector('[data-mode="harness"] .dot');
  const statusText = shadow.querySelector('[data-mode="harness"] .status-text');

  function renderStatus() {
    statusDot.className = 'dot ' + status;
    statusText.textContent = statusMsg || STATUS_LABELS[status];
  }

  function setStatus(next, msg) {
    status = next;
    statusMsg = msg || '';
    renderStatus();
  }

  window.__dshShell = { setStatus };

  function openDrawer() {
    drawer.classList.add('show');
    backdrop.classList.add('show');
  }

  function closeDrawer() {
    drawer.classList.remove('show');
    backdrop.classList.remove('show');
    // return to mode view when closing
    setTimeout(() => {
      modeView.classList.remove('hidden');
      settingsView.classList.add('hidden');
    }, 200);
  }

  function showSettings() {
    modeView.classList.add('hidden');
    settingsView.classList.remove('hidden');
    renderThemePreview();
  }

  function showModeView() {
    settingsView.classList.add('hidden');
    modeView.classList.remove('hidden');
  }

  function renderThemePreview() {
    if (!themePreview) return;
    if (themeConfig.background) {
      themePreview.style.backgroundImage = `url("${themeConfig.background}")`;
      themePreview.textContent = themeConfig.name || '自定义主题';
    } else if (themeConfig.customCss) {
      themePreview.style.backgroundImage = '';
      themePreview.style.cssText += themeConfig.customCss;
      themePreview.textContent = themeConfig.name || 'CSS 主题';
    } else {
      themePreview.style.backgroundImage = '';
      themePreview.textContent = '当前无背景';
    }
  }

  btn.addEventListener('click', openDrawer);
  backdrop.addEventListener('click', closeDrawer);
  settingsBtn.addEventListener('click', (e) => { e.stopPropagation(); showSettings(); });
  backBtn.addEventListener('click', showModeView);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });

  shadow.querySelectorAll('.item').forEach((item) => {
    if (item.dataset.mode === currentMode) item.classList.add('active');
    item.addEventListener('click', () => {
      closeDrawer();
      const url = item.dataset.mode === 'harness' ? HARNESS_URL : CHAT_URL;
      if (location.href !== url) location.href = url;
    });
  });

  importThemeBtn.addEventListener('click', importThemeFile);
  bgImageBtn.addEventListener('click', pickBackgroundImage);
  clearBgBtn.addEventListener('click', clearBackground);
  shadow.querySelectorAll('[data-preset]').forEach((p) => {
    p.addEventListener('click', () => applyPreset(p.dataset.preset));
  });

  if (currentMode === 'harness') setStatus('ready');
  renderStatus();

  // Load persisted theme and apply it to the host document so it affects both Harness and chat.deepseek.com
  loadThemeConfig().then(() => {
    applyThemeStyle();
    renderThemePreview();
  });

  if (document.body) {
    document.body.appendChild(root);
  } else {
    document.addEventListener('DOMContentLoaded', () => document.body.appendChild(root));
  }
})();