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
  const ICON_SETTINGS =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const ICON_BACK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>';
  const ICON_IMAGE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
  const ICON_UPLOAD =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>';
  const ICON_FOLDER =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
  const ICON_ZIP =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/><path d="M10 16h4"/><path d="M12 12v4"/></svg>';

  let status = 'starting';
  let statusMsg = '';

  const host = location.host;
  const currentMode = HARNESS_HOSTS.includes(host) ? 'harness' : 'chat';

  // Theme state persisted in app_data via Rust commands.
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

  const DIAG_KEY = 'dsh-shell-diagnostics';

  function recordDiagnostic(kind, ok, detail) {
    const entry = {
      kind,
      ok: !!ok,
      detail: detail == null ? '' : String(detail),
      at: new Date().toISOString(),
    };
    try {
      const list = JSON.parse(localStorage.getItem(DIAG_KEY) || '[]');
      list.push(entry);
      localStorage.setItem(DIAG_KEY, JSON.stringify(list.slice(-100)));
    } catch (e) { /* localStorage may be unavailable on some origins */ }
    (ok ? console.log : console.error)(`[dsh-shell][diag] ${kind} ${ok ? 'OK' : 'FAIL'}:`, detail);
    if (rawInvoke) {
      invoke('append-diagnostic-log', { line: JSON.stringify(entry) }).catch((e) => {
        console.error('[dsh-shell][diag] write log failed:', e);
      });
    }
    return entry;
  }

  function showError(msg) {
    if (TAURI && TAURI.dialog && TAURI.dialog.message) {
      Promise.resolve(TAURI.dialog.message(msg, '提示')).catch(() => {
        if (typeof window !== 'undefined' && window.alert) window.alert(msg);
      });
    } else if (typeof window !== 'undefined' && window.alert) {
      window.alert(msg);
    } else {
      console.error('[dsh-shell] ' + msg);
    }
  }

  async function loadThemeConfig() {
    if (!rawInvoke) {
      recordDiagnostic('load-theme-config', false, 'rawInvoke unavailable');
      return;
    }
    try {
      const text = await invoke('load-theme-config');
      recordDiagnostic('load-theme-config', true, text === null ? 'no config' : 'config loaded');
      if (text) {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') {
          themeConfig = { ...themeConfig, ...parsed };
        }
      }
    } catch (e) {
      const detail = e && e.message ? e.message : String(e);
      recordDiagnostic('load-theme-config', false, detail);
      logError('load theme config', e);
    }
  }

  async function saveThemeConfig(config) {
    themeConfig = { ...themeConfig, ...config };
    if (!rawInvoke) return;
    try {
      await invoke('save-theme-config', { config: JSON.stringify(themeConfig) });
      recordDiagnostic('save-theme-config', true, 'saved');
    } catch (e) {
      const detail = e && e.message ? e.message : String(e);
      recordDiagnostic('save-theme-config', false, detail);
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
      `;
      // Only Harness containers should be forced transparent to reveal the
      // imported scene. On chat.deepseek.com this hides the app's own
      // sidebar/dialog backgrounds, making the UI disappear.
      if (currentMode === 'harness') {
        css += `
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
    }

    // Bridge the imported theme into the Harness design system (--dsw-* tokens).
    // chat.deepseek.com does not use these tokens, so this is harmless there too.
    const accent = cfg.accent || '#4d90fe';
    if (accent) {
      css += `
        :root {
          --dsw-alias-brand-primary-new-colorprimary-new-color: ${accent};
          --dsw-static-deepseek-450: ${accent};
          --dsw-alias-interactive-bg-active: color-mix(in srgb, ${accent} 18%, transparent);
          --dsw-alias-interactive-bg-hover: color-mix(in srgb, ${accent} 10%, transparent);
          --dsw-alias-interactive-bg-hover-solid: color-mix(in srgb, ${accent} 14%, transparent);
        }
      `;
    }

    if (cfg.background) {
      css += `
        :root {
          --dsw-alias-bg-base: transparent;
          --dsw-alias-bg-layer-1: transparent;
          --dsw-alias-bg-layer-2: transparent;
          --dsw-alias-bg-layer-3: transparent;
          --dsw-specific-menu: transparent;
        }
      `;
    }

    if (cfg.customCss) {
      css += '\n' + cfg.customCss;
    }

    style.textContent = css;

    // Let the shell drawer follow the imported theme accent.
    if (drawer) {
      drawer.style.setProperty('--dsh-accent', cfg.accent || '#4d90fe');
    }
  }

  let webThemeCleanup = null;

  async function applyPluginWebTheme() {
    if (webThemeCleanup) {
      webThemeCleanup();
      webThemeCleanup = null;
    }
    if (currentMode !== 'chat' || !themeConfig || !themeConfig.plugin?.root) {
      return;
    }
    let assets;
    try {
      assets = await invoke('read-theme-web-assets', { pluginRoot: themeConfig.plugin.root });
    } catch (e) {
      const detail = e && e.message ? e.message : String(e);
      recordDiagnostic('read-theme-web-assets', false, detail);
      return;
    }
    if (!assets || (!assets.dayScene && !assets.nightScene)) return;

    const isDark = () => (
      (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches)
      || document.body?.hasAttribute('data-ds-dark-theme')
    );
    const pick = (dayKey, nightKey) => {
      const dark = isDark();
      const value = dark ? assets[nightKey] : assets[dayKey];
      return value || assets[dayKey] || assets[nightKey] || null;
    };

    const elements = [];
    const cleanup = () => {
      for (const el of elements) el.remove();
      media?.removeEventListener?.('change', onChange);
    };

    const addImage = (src, cssText) => {
      if (!src) return null;
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      img.style.cssText = cssText;
      document.body.append(img);
      elements.push(img);
      return img;
    };

    const host = document.createElement('div');
    host.dataset.skinChrome = 'web-plugin-theme';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;inset:0;z-index:-1;pointer-events:none;background-size:cover;background-position:center;';
    host.style.backgroundImage = `url("${pick('dayScene', 'nightScene')}")`;
    document.body.append(host);
    elements.push(host);

    const findContainer = (selectors) => {
      for (const s of selectors) {
        const el = document.querySelector(s);
        if (el) return el;
      }
      return null;
    };
    const ensureRelative = (el) => {
      if (el && getComputedStyle(el).position === 'static') el.style.position = 'relative';
    };
    const placeImage = (src, container, insideCss, fallbackCss) => {
      if (!src) return null;
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      if (container) {
        ensureRelative(container);
        img.style.cssText = 'position:absolute;pointer-events:none;z-index:9990;' + insideCss;
        container.append(img);
      } else {
        img.style.cssText = fallbackCss;
        document.body.append(img);
      }
      elements.push(img);
      return img;
    };

    const sidebar = findContainer([
      'nav',
      'aside',
      '[role="complementary"]',
      '[role="navigation"]',
      '[class*="sidebar"]',
      '[class*="sideBar"]',
      '[class*="left-panel"]',
      '[class*="leftPanel"]',
      '[class*="conversation"]',
      '[class*="chat-list"]',
      '[class*="chatList"]',
      '[class*="history"]',
      '[class*="session"]',
      '[class*="thread"]',
      '[class*="menu"]',
      '[aria-label*="sidebar" i]',
      '[aria-label*="对话" i]',
      '[aria-label*="会话" i]',
      '[aria-label*="聊天" i]',
    ]);
    const header = findContainer(['header', '[class*="header"]', '[class*="navbar"]', '[class*="titlebar"]', '[class*="top-bar"]', '[class*="topBar"]']);
    const composer = findContainer(['textarea', '[contenteditable="true"]', '[class*="composer"]', '[class*="chat-input"]', '[class*="chatInput"]', '[class*="input-area"]', '[class*="inputArea"]']);
    recordDiagnostic('web-dom-probe', true, `sidebar=${!!sidebar} header=${!!header} composer=${!!composer}`);

    const companion = addImage(
      pick('dayCompanion', 'nightCompanion'),
      'position:fixed;left:16px;bottom:16px;z-index:9999;pointer-events:none;max-width:180px;opacity:.9;',
    );

    const topTrim = placeImage(
      pick('dayTopTrim', 'nightTopTrim'),
      header,
      'top:0;left:50%;transform:translateX(-50%);width:100%;height:48px;object-fit:cover;object-position:top;opacity:.9;',
      'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:9990;pointer-events:none;width:100%;height:64px;object-fit:cover;object-position:top;opacity:.9;',
    );
    const bottomTrim = placeImage(
      pick('dayBottomTrim', 'nightBottomTrim'),
      composer ? composer.closest('form, [class*="composer"], [class*="chat-input"], [class*="input-area"], main, body') : null,
      'bottom:-6px;left:50%;transform:translateX(-50%);width:100%;height:48px;object-fit:cover;object-position:bottom;opacity:.9;',
      'position:fixed;bottom:0;left:50%;transform:translateX(-50%);z-index:9990;pointer-events:none;width:100%;height:64px;object-fit:cover;object-position:bottom;opacity:.9;',
    );
    const sidebarCorner = placeImage(
      pick('daySidebarCorner', 'nightSidebarCorner'),
      sidebar,
      'top:0;left:0;width:100px;opacity:.85;',
      'position:fixed;left:0;top:80px;z-index:9990;pointer-events:none;width:120px;opacity:.85;',
    );
    const medallion = placeImage(
      pick('dayMedallion', 'nightMedallion'),
      header,
      'top:8px;right:8px;width:56px;opacity:.9;',
      'position:fixed;right:24px;top:24px;z-index:9990;pointer-events:none;width:72px;opacity:.9;',
    );
    const composerRail = placeImage(
      pick('dayComposerRail', 'nightComposerRail'),
      composer ? composer.closest('form, [class*="composer"], [class*="chat-input"], [class*="input-area"], main') : null,
      'bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);width:min(640px,100%);opacity:.85;',
      'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:9990;pointer-events:none;width:min(720px,90vw);opacity:.85;',
    );

    // Lightweight atmosphere: bubbles by day, stars by night.
    const style = document.createElement('style');
    style.dataset.skinChrome = 'web-plugin-atmosphere-style';
    style.textContent = `
      @keyframes dshWebBubbleRise {
        0% { transform: translateY(0) translateX(0); opacity: 0; }
        10% { opacity: .7; }
        100% { transform: translateY(-110vh) translateX(var(--drift, 0px)); opacity: 0; }
      }
      @keyframes dshWebStarDrift {
        0% { transform: translate(0, 0); opacity: 0; }
        10% { opacity: .8; }
        100% { transform: translate(var(--drift, 20px), -60vh); opacity: 0; }
      }
    `;
    document.head.append(style);
    elements.push(style);

    const atmosphere = document.createElement('div');
    atmosphere.setAttribute('aria-hidden', 'true');
    atmosphere.style.cssText = 'position:fixed;inset:0;z-index:9980;pointer-events:none;overflow:hidden;';
    const dark = isDark();
    for (let i = 0; i < 18; i++) {
      const p = document.createElement('span');
      const size = dark ? (2 + Math.random() * 2) : (4 + Math.random() * 6);
      const left = Math.random() * 100;
      const duration = 12 + Math.random() * 12;
      const delay = -Math.random() * 20;
      const drift = (Math.random() * 60 - 30).toFixed(1);
      p.style.cssText = `position:absolute;left:${left}%;bottom:-20px;width:${size}px;height:${size}px;border-radius:50%;background:${dark ? 'rgba(255,255,255,.7)' : 'rgba(180,220,255,.6)'};animation:${dark ? 'dshWebStarDrift' : 'dshWebBubbleRise'} ${duration}s linear ${delay}s infinite;--drift:${drift}px;`;
      atmosphere.append(p);
    }
    document.body.append(atmosphere);
    elements.push(atmosphere);

    const media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
    const onChange = () => {
      host.style.backgroundImage = `url("${pick('dayScene', 'nightScene')}")`;
      if (companion) companion.src = pick('dayCompanion', 'nightCompanion');
      if (topTrim) topTrim.src = pick('dayTopTrim', 'nightTopTrim');
      if (bottomTrim) bottomTrim.src = pick('dayBottomTrim', 'nightBottomTrim');
      if (sidebarCorner) sidebarCorner.src = pick('daySidebarCorner', 'nightSidebarCorner');
      if (medallion) medallion.src = pick('dayMedallion', 'nightMedallion');
      if (composerRail) composerRail.src = pick('dayComposerRail', 'nightComposerRail');
    };
    media?.addEventListener?.('change', onChange);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = isDark() ? '白昼' : '夜间';
    toggle.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:10001;pointer-events:auto;border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:6px 14px;background:rgba(20,20,30,.55);color:#fff;font-size:12px;cursor:pointer;backdrop-filter:blur(6px);';
    toggle.addEventListener('click', () => {
      const nextDark = !isDark();
      if (nextDark) document.body.setAttribute('data-ds-dark-theme', '');
      else document.body.removeAttribute('data-ds-dark-theme');
      document.documentElement.classList.toggle('dark', nextDark);
      onChange();
      toggle.textContent = nextDark ? '白昼' : '夜间';
    });
    document.body.append(toggle);
    elements.push(toggle);

    webThemeCleanup = cleanup;
  }

  function detectionSummary(imported) {
    const d = (imported && imported.detected) || {};
    const manifests = Array.isArray(d.manifests) ? d.manifests.length : 0;
    const cssFiles = Array.isArray(d.cssFiles) ? d.cssFiles.length : 0;
    const images = Array.isArray(d.images) ? d.images.length : 0;
    const parts = [];
    if (manifests) parts.push(`${manifests} 个清单`);
    if (cssFiles) parts.push(`${cssFiles} 个 CSS`);
    if (images) parts.push(`${images} 张图片`);
    return parts.length ? parts.join('、') : '未识别到明显主题内容';
  }

  function scheduleHarnessReload(message) {
    if (currentMode !== 'harness') return;
    setSettingsStatus((message || '主题已更新') + '，正在重启 Harness…');
    setTimeout(() => {
      if (rawInvoke) {
        invoke('restart-harness').catch((e) => {
          const detail = e && e.message ? e.message : String(e);
          recordDiagnostic('restart-harness', false, detail);
          try { location.reload(); } catch (_) { /* ignore */ }
        });
      } else {
        try { location.reload(); } catch (e) { /* ignore */ }
      }
    }, 600);
  }

  async function installPluginIfNeeded(imported) {
    if (!imported || imported.kind !== 'plugin' || !imported.plugin || !imported.plugin.root) {
      return null;
    }
    const nextPackage = imported.plugin.packageName;
    const currentPackage = themeConfig && themeConfig.kind === 'plugin' && themeConfig.plugin
      ? themeConfig.plugin.packageName
      : null;

    if (currentPackage && currentPackage !== nextPackage) {
      setSettingsStatus('正在停用当前主题插件…');
      try {
        const removed = await invoke('uninstall-theme-plugin', { packageName: currentPackage });
        recordDiagnostic('uninstall-theme-plugin', true, removed || currentPackage);
      } catch (e) {
        const detail = e && e.message ? e.message : String(e);
        recordDiagnostic('uninstall-theme-plugin', false, detail);
        throw new Error('停用旧主题插件失败：' + detail);
      }
    }

    setSettingsStatus('检测到插件皮肤，正在安装到 Harness…');
    const result = await invoke('install-theme-plugin', { pluginPath: imported.plugin.root });
    recordDiagnostic('install-theme-plugin', true, result || 'installed');
    return result;
  }

  async function importThemeFolder() {
    if (!rawInvoke) {
      recordDiagnostic('pick-theme-folder', false, 'rawInvoke unavailable');
      showError('当前环境不支持文件选择，请在 Tauri 桌面端使用。');
      return;
    }
    try {
      const imported = await invoke('pick-theme-folder');
      if (!imported || typeof imported !== 'object') throw new Error('无效的主题文件夹');
      recordDiagnostic('pick-theme-folder', true, imported.name || 'folder picked');
      await installPluginIfNeeded(imported);

      await saveThemeConfig({
        name: imported.name || '导入主题',
        kind: imported.kind || 'css',
        accent: imported.accent || null,
        vars: imported.vars || {},
        customCss: imported.customCss || '',
        background: imported.background || null,
        plugin: imported.plugin || null,
      });
      applyThemeStyle();
      renderThemePreview();
      void applyPluginWebTheme();
      setSettingsStatus('已导入主题：' + (imported.name || '未命名') + '（' + detectionSummary(imported) + '）');
      scheduleHarnessReload('主题插件已安装');
    } catch (e) {
      const detail = e && e.message ? e.message : String(e);
      recordDiagnostic('pick-theme-folder', false, detail);
      logError('import theme folder', e);
      showError('导入主题失败：' + detail);
    }
  }

  async function importThemeArchive() {
    if (!rawInvoke) {
      recordDiagnostic('pick-theme-archive', false, 'rawInvoke unavailable');
      showError('当前环境不支持文件选择，请在 Tauri 桌面端使用。');
      return;
    }
    try {
      const imported = await invoke('pick-theme-archive');
      if (!imported || typeof imported !== 'object') throw new Error('无效的主题压缩包');
      recordDiagnostic('pick-theme-archive', true, imported.name || 'archive picked');
      await installPluginIfNeeded(imported);

      await saveThemeConfig({
        name: imported.name || '导入主题',
        kind: imported.kind || 'css',
        accent: imported.accent || null,
        vars: imported.vars || {},
        customCss: imported.customCss || '',
        background: imported.background || null,
        plugin: imported.plugin || null,
      });
      applyThemeStyle();
      renderThemePreview();
      void applyPluginWebTheme();
      setSettingsStatus('已解压并导入主题：' + (imported.name || '未命名') + '（' + detectionSummary(imported) + '）');
      scheduleHarnessReload('主题插件已安装');
    } catch (e) {
      const detail = e && e.message ? e.message : String(e);
      recordDiagnostic('pick-theme-archive', false, detail);
      logError('import theme archive', e);
      showError('导入主题失败：' + detail);
    }
  }

  async function pickBackgroundImage() {
    if (!rawInvoke) {
      recordDiagnostic('pick-background-image', false, 'rawInvoke unavailable');
      showError('当前环境不支持文件选择，请在 Tauri 桌面端使用。');
      return;
    }
    try {
      const dataUrl = await invoke('pick-background-image');
      recordDiagnostic('pick-background-image', true, 'image picked');
      await saveThemeConfig({ background: dataUrl, name: themeConfig.name || '自定义背景' });
      applyThemeStyle();
      renderThemePreview();
      setSettingsStatus('已设置自定义图片背景');
    } catch (e) {
      const detail = e && e.message ? e.message : String(e);
      recordDiagnostic('pick-background-image', false, detail);
      logError('pick background', e);
      showError('设置背景失败：' + detail);
    }
  }

  async function clearTheme() {
    if (rawInvoke) {
      setSettingsStatus('正在停用已安装的主题插件…');
      try {
        const removed = await invoke('uninstall-all-theme-plugins');
        recordDiagnostic('uninstall-all-theme-plugins', true, (removed || []).join(', ') || 'none');
      } catch (e) {
        const detail = e && e.message ? e.message : String(e);
        recordDiagnostic('uninstall-all-theme-plugins', false, detail);
        showError('停用主题插件失败：' + detail);
      }
    }

    themeConfig = { name: '默认', background: null, customCss: '', vars: {} };
    if (rawInvoke) {
      try {
        await invoke('save-theme-config', { config: JSON.stringify(themeConfig) });
        recordDiagnostic('save-theme-config', true, 'cleared');
      } catch (e) {
        const detail = e && e.message ? e.message : String(e);
        recordDiagnostic('save-theme-config', false, detail);
        logError('save default theme', e);
      }
    }
    applyThemeStyle();
    renderThemePreview();
    void applyPluginWebTheme();
    setSettingsStatus('已恢复默认主题');
    scheduleHarnessReload('主题插件已停用');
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
        position: fixed; top: 0; right: 0; height: 100%; width: 320px; z-index: 2147483647;
        background: transparent;
        color: #fff;
        transform: translateX(100%); transition: transform 0.2s ease;
        padding: 20px 16px; display: flex; flex-direction: column; gap: 8px;
        border-left: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: -10px 0 50px rgba(0, 0, 0, 0.35);
      }
      #drawer.show { transform: translateX(0); }
      #title { font-size: 15px; font-weight: 600; margin: 0 0 12px; }
      .section { flex: 1; display: flex; flex-direction: column; gap: 8px; overflow: hidden; }
      .item {
        display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 10px;
        cursor: pointer; border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.06);
        color: #fff; text-align: left;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
        transition: background 0.15s, border-color 0.15s, transform 0.12s;
      }
      .item:hover { background: rgba(255, 255, 255, 0.12); border-color: rgba(255, 255, 255, 0.18); transform: translateY(-1px); }
      .item.active { background: color-mix(in srgb, var(--dsh-accent, #4d90fe) 22%, transparent); border-color: var(--dsh-accent, #4d90fe); box-shadow: 0 4px 14px color-mix(in srgb, var(--dsh-accent, #4d90fe) 25%, transparent); }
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

      /* Footer with settings button — the circled bottom-right slot in the drawer */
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
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
        transition: background 0.15s, transform 0.12s;
      }
      #settings-btn:hover { background: rgba(255, 255, 255, 0.16); border-color: var(--dsh-accent, #4d90fe); transform: translateY(-1px); }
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
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 12px;
        padding: 14px;
        margin-bottom: 12px;
      }
      .card-title { font-size: 13px; font-weight: 600; color: #fff; margin: 0 0 12px; }
      .theme-preview {
        width: 100%; height: 96px; border-radius: 10px;
        background: rgba(255, 255, 255, 0.08);
        background-size: cover; background-position: center;
        border: 1px dashed rgba(255, 255, 255, 0.25);
        margin-bottom: 12px;
        display: flex; align-items: center; justify-content: center;
        font-size: 12px; color: rgba(255, 255, 255, 0.55);
        text-align: center; padding: 8px; overflow: hidden;
      }
      .row { display: flex; gap: 8px; margin-bottom: 8px; }
      .btn-secondary {
        flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px;
        padding: 10px 6px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.08); color: #fff; cursor: pointer; font-size: 12px;
        transition: background 0.15s;
      }
      .btn-secondary:hover { background: rgba(255, 255, 255, 0.14); }
      .btn-secondary svg { width: 16px; height: 16px; flex-shrink: 0; }
      .btn-danger {
        width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px;
        padding: 10px; border-radius: 8px; border: 1px solid rgba(255, 99, 99, 0.35);
        background: rgba(255, 99, 99, 0.08); color: #ffb3b3; cursor: pointer; font-size: 13px;
        transition: background 0.15s;
      }
      .btn-danger:hover { background: rgba(255, 99, 99, 0.16); }
      .settings-status {
        font-size: 12px; color: rgba(255, 255, 255, 0.65);
        margin-top: 10px; min-height: 16px; line-height: 1.4;
        word-break: break-all;
      }
      .diagnostics-text {
        white-space: pre-wrap;
        word-break: break-all;
        font-size: 11px;
        line-height: 1.5;
        max-height: 180px;
        overflow: auto;
        background: rgba(0, 0, 0, 0.25);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 8px;
        padding: 8px;
        margin: 0 0 8px;
        color: rgba(255, 255, 255, 0.82);
      }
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
            <div id="theme-preview" class="theme-preview">当前无主题</div>
            <div class="row">
              <button id="import-folder-btn" class="btn-secondary" title="选择包含 skin.json / theme.json / CSS / 图片的主题文件夹">${ICON_FOLDER}<span>导入文件夹</span></button>
              <button id="import-archive-btn" class="btn-secondary" title="选择 zip 压缩包，自动解压后识别">${ICON_ZIP}<span>导入压缩包</span></button>
            </div>
            <div class="row">
              <button id="bg-image-btn" class="btn-secondary">${ICON_IMAGE}<span>图片背景</span></button>
              <button id="clear-theme-btn" class="btn-danger">恢复默认</button>
            </div>
            <div class="settings-status" id="settings-status">未导入主题</div>
          </div>
          <div class="card">
            <h3 class="card-title">诊断</h3>
            <pre id="diagnostics-text" class="diagnostics-text">尚未运行探测</pre>
            <div class="row">
              <button id="probe-btn" class="btn-secondary">${ICON_SWITCH}<span>运行 Tauri 探测</span></button>
              <button id="copy-diagnostics-btn" class="btn-secondary">复制诊断</button>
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
  const importFolderBtn = shadow.getElementById('import-folder-btn');
  const importArchiveBtn = shadow.getElementById('import-archive-btn');
  const bgImageBtn = shadow.getElementById('bg-image-btn');
  const clearThemeBtn = shadow.getElementById('clear-theme-btn');
  const settingsStatus = shadow.getElementById('settings-status');
  const diagnosticsText = shadow.getElementById('diagnostics-text');
  const probeBtn = shadow.getElementById('probe-btn');
  const copyDiagnosticsBtn = shadow.getElementById('copy-diagnostics-btn');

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
    // Return to mode view when closing.
    setTimeout(() => {
      modeView.classList.remove('hidden');
      settingsView.classList.add('hidden');
    }, 200);
  }

  function showSettings() {
    modeView.classList.add('hidden');
    settingsView.classList.remove('hidden');
    renderThemePreview();
    renderDiagnostics();
  }

  function showModeView() {
    settingsView.classList.add('hidden');
    modeView.classList.remove('hidden');
  }

  function setSettingsStatus(text) {
    if (settingsStatus) settingsStatus.textContent = text;
  }

  function renderThemePreview() {
    if (!themePreview) return;
    if (themeConfig.background) {
      themePreview.style.backgroundImage = `url("${themeConfig.background}")`;
      themePreview.textContent = themeConfig.name || '自定义背景';
    } else if (themeConfig.customCss) {
      themePreview.style.backgroundImage = '';
      themePreview.textContent = themeConfig.name || 'CSS 主题';
    } else {
      themePreview.style.backgroundImage = '';
      themePreview.textContent = '当前无主题';
    }
  }

  function renderDiagnostics() {
    if (!diagnosticsText) return;
    try {
      const list = JSON.parse(localStorage.getItem(DIAG_KEY) || '[]');
      const lines = list.slice(-30).map((e) =>
        `${e.at} ${e.kind} ${e.ok ? 'OK' : 'FAIL'} ${e.detail}`
      );
      diagnosticsText.textContent = lines.length ? lines.join('\n') : '暂无诊断记录';
    } catch (e) {
      diagnosticsText.textContent = '无法读取诊断记录';
    }
  }

  async function runTauriProbe() {
    const lines = [];
    lines.push(`time=${new Date().toISOString()}`);
    lines.push(`__TAURI__=${!!TAURI}`);
    lines.push(`rawInvoke=${!!rawInvoke}`);
    if (diagnosticsText) diagnosticsText.textContent = '正在探测…';
    if (rawInvoke) {
      try {
        const text = await invoke('load-theme-config');
        lines.push(`load-theme-config=OK ${text === null ? 'null' : 'config'}`);
        recordDiagnostic('probe-load-theme-config', true, text === null ? 'null' : 'config');
      } catch (e) {
        const detail = e && e.message ? e.message : String(e);
        lines.push(`load-theme-config=FAIL ${detail}`);
        recordDiagnostic('probe-load-theme-config', false, detail);
      }
      try {
        await invoke('append-diagnostic-log', { line: 'probe from shell-ui' });
        lines.push('append-diagnostic-log=OK');
        recordDiagnostic('probe-append-diagnostic-log', true, 'ok');
      } catch (e) {
        const detail = e && e.message ? e.message : String(e);
        lines.push(`append-diagnostic-log=FAIL ${detail}`);
        recordDiagnostic('probe-append-diagnostic-log', false, detail);
      }
    }
    const text = lines.join('\n');
    if (diagnosticsText) diagnosticsText.textContent = text;
    return text;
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

  importFolderBtn.addEventListener('click', importThemeFolder);
  importArchiveBtn.addEventListener('click', importThemeArchive);
  bgImageBtn.addEventListener('click', pickBackgroundImage);
  clearThemeBtn.addEventListener('click', clearTheme);
  probeBtn.addEventListener('click', async () => {
    await runTauriProbe();
    setSettingsStatus('探测完成，请查看诊断');
  });
  copyDiagnosticsBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(diagnosticsText.textContent || '');
      setSettingsStatus('诊断信息已复制');
    } catch (e) {
      setSettingsStatus('复制失败：' + (e && e.message ? e.message : e));
    }
  });

  if (currentMode === 'harness') setStatus('ready');
  renderStatus();

  // Load persisted theme and apply it to the host document so it affects both
  // Harness and chat.deepseek.com.
  loadThemeConfig().then(() => {
    applyThemeStyle();
    renderThemePreview();
    void applyPluginWebTheme();
    if (themeConfig && themeConfig.name && themeConfig.name !== '默认') {
      setSettingsStatus('当前主题：' + themeConfig.name);
    }
  });

  if (document.body) {
    document.body.appendChild(root);
  } else {
    document.addEventListener('DOMContentLoaded', () => document.body.appendChild(root));
  }
})();
