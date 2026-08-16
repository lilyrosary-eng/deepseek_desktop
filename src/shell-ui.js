(() => {
  if (window.__dshShellMounted) return;
  window.__dshShellMounted = true;

  const shellConfig = window.__dshShellConfig || {};
  const HARNESS_URL = shellConfig.harnessUrl || 'http://127.0.0.1:3080';
  const harnessUrlObj = new URL(HARNESS_URL);
  const HARNESS_HOSTS = [harnessUrlObj.host];
  if (harnessUrlObj.hostname === '127.0.0.1') {
    HARNESS_HOSTS.push('localhost:' + harnessUrlObj.port);
  }
  const CHAT_URL = 'https://chat.deepseek.com';

  const STATUS_LABELS = { starting: '正在启动', ready: '运行中', failed: '启动失败' };

  const ICON_SWITCH =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>';
  const ICON_BOT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 4v4"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/><path d="M8 21v1M16 21v1"/></svg>';
  const ICON_CHAT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

  let status = 'starting';
  let statusMsg = '';

  const host = location.host;
  const currentMode = HARNESS_HOSTS.includes(host) ? 'harness' : 'chat';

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
    </style>
    <button id="btn" title="切换模式" aria-label="切换模式">${ICON_SWITCH}</button>
    <div id="backdrop"></div>
    <aside id="drawer" role="dialog" aria-label="模式切换">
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
    </aside>
  `;

  const btn = shadow.getElementById('btn');
  const backdrop = shadow.getElementById('backdrop');
  const drawer = shadow.getElementById('drawer');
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
  }

  btn.addEventListener('click', openDrawer);
  backdrop.addEventListener('click', closeDrawer);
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

  if (currentMode === 'harness') setStatus('ready');
  renderStatus();
  if (document.body) {
    document.body.appendChild(root);
  } else {
    document.addEventListener('DOMContentLoaded', () => document.body.appendChild(root));
  }
})();