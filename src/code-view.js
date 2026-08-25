(() => {
  const invoke = window.__TAURI__?.core?.invoke || window.__TAURI__?.invoke;
  const listen = window.__TAURI__?.event?.listen;
  const initialParams = new URLSearchParams(location.search);
  const initialPath = initialParams.get('path') || '', initialWorkspaceRoot = initialParams.get('workspaceRoot') || '';
  const source = document.getElementById('source'), highlight = document.getElementById('highlight'), gutter = document.getElementById('gutter');
  const tabsEl = document.getElementById('tabs'), save = document.getElementById('save'), status = document.getElementById('status'), dirtyEl = document.getElementById('dirty');
  const findbar = document.getElementById('findbar'), findInput = document.getElementById('find-input'), replaceInput = document.getElementById('replace-input'), findCount = document.getElementById('find-count');
  const preview = document.getElementById('preview'), viewMode = document.getElementById('view-mode'), previewToggle = document.getElementById('preview-toggle'), codeToggle = document.getElementById('code-toggle');
  const terminalToggle = document.getElementById('terminal-toggle'), terminalMenu = document.getElementById('terminal-menu');
  const tabs = new Map(); let activePath = '';
  const languageNames = {js:'JavaScript',jsx:'JavaScript',ts:'TypeScript',tsx:'TypeScript',rs:'Rust',py:'Python',go:'Go',java:'Java',json:'JSON',css:'CSS',scss:'SCSS',html:'HTML',htm:'HTML',md:'Markdown',markdown:'Markdown',yaml:'YAML',yml:'YAML',toml:'TOML',sh:'Shell',sql:'SQL',xml:'XML',vue:'Vue',svelte:'Svelte'};
  const esc = value => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const cursorEl = document.getElementById('cursor'), languageEl = document.getElementById('language');
  const previewableExtensions = new Set(['md','markdown','html','htm','js','jsx','ts','tsx','css','scss','vue','svelte']);
  function extension(path) { return path.split(/[\\/.]/).pop().toLowerCase(); }
  function isPreviewable(path) { return previewableExtensions.has(extension(path)); }
  function markdownToHtml(value) {
    const safe = esc(value);
    return safe.replace(/^### (.+)$/gm, '<h3>$1</h3>').replace(/^## (.+)$/gm, '<h2>$1</h2>').replace(/^# (.+)$/gm, '<h1>$1</h1>').replace(/^[-*] (.+)$/gm, '<li>$1</li>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\n\n/g, '</p><p>').replace(/^(?!<h[1-3]>|<li>)(.+)$/gm, '<p>$1</p>').replace(/(<li>.*<\/li>\n?)+/g, value => `<ul>${value}</ul>`);
  }
  function renderPreview(tab) {
    const ext = extension(activePath);
    if (ext === 'html' || ext === 'htm') {
      preview.replaceChildren();
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.srcdoc = tab.content;
      preview.append(frame);
    } else if (ext === 'md' || ext === 'markdown') {
      preview.innerHTML = `<article class="markdown-preview">${markdownToHtml(tab.content)}</article>`;
    } else {
      preview.textContent = '此文件属于前端源码，但当前仅支持 HTML 和 Markdown 的可视化预览；请切换回代码视图查看 TSX、JS、CSS 等源码。';
    }
  }
  function setView(mode) {
    const code = mode === 'code';
    source.classList.toggle('hidden', !code); highlight.classList.toggle('hidden', !code); gutter.classList.toggle('hidden', !code); preview.classList.toggle('hidden', code);
    codeToggle.classList.toggle('active', code); previewToggle.classList.toggle('active', !code);
    const tab = tabs.get(activePath); if (!code && tab) renderPreview(tab);
  }
  function colorize(value) { const re=/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*|#.*|\/\*[\s\S]*?\*\/|\b\d+(?:\.\d+)?\b|\b(?:const|let|var|function|return|if|else|for|while|class|import|from|export|async|await|new|pub|fn|struct|impl|use|mod|match|true|false|null|None|Some|self|this|def|in|try|catch|throw|type|interface|extends|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE)\b)/g; let out='',last=0,m; while((m=re.exec(value))){out+=esc(value.slice(last,m.index));const raw=m[0],cls=/^(\/\/|#|\/\*)/.test(raw)?'hl-comment':/^['"`]/.test(raw)?'hl-string':/^\d/.test(raw)?'hl-number':'hl-keyword';out+=`<span class="${cls}">${esc(raw)}</span>`;last=m.index+raw.length} return out+esc(value.slice(last)); }
  function render() { const value=source.value; highlight.innerHTML=colorize(value)+(value.endsWith('\n')?' ':''); gutter.innerHTML=value.split('\n').map((_,i)=>`<div>${i+1}</div>`).join(''); const tab=tabs.get(activePath); if(tab){tab.content=value;tab.dirty=value!==tab.original} save.disabled=!tab?.dirty; status.textContent=tab?.dirty?'有未保存修改':'已保存'; renderTabs(); updateCursor(); }
  function renderTabs(){ tabsEl.innerHTML=''; for(const [path,tab] of tabs){const el=document.createElement('div');el.className='tab '+(path===activePath?'active':''); const name=path.split(/[\\/]/).pop(); el.innerHTML=`<span>${esc(name)}${tab.dirty?' <span class="dirty-dot">●</span>':''}</span><span class="close">×</span>`;el.onclick=e=>e.target.classList.contains('close')?closeTab(path):activate(path);tabsEl.append(el)} }
  function updateCursor(){const pos=source.selectionStart||0, before=source.value.slice(0,pos), line=before.split('\n').length, col=pos-(before.lastIndexOf('\n')+1)+1;cursorEl.textContent=`Ln ${line}, Col ${col}`}
  function sync(){highlight.scrollTop=source.scrollTop;highlight.scrollLeft=source.scrollLeft;gutter.scrollTop=source.scrollTop}
  async function openPath(path, workspaceRoot=''){if(!path||tabs.has(path)){if(path)activate(path);return} try{const content=await invoke('read-file-content',{path});tabs.set(path,{original:content,content,dirty:false,workspaceRoot:initialWorkspaceRoot});activate(path)}catch(e){status.textContent='加载失败: '+e}}
  function activate(path){const tab=tabs.get(path);if(!tab)return;activePath=path;source.value=tab.content;document.getElementById('file-path')?.replaceChildren(document.createTextNode(path));document.title=`${path.split(/[\\/]/).pop()} - 代码编辑器`;languageEl.textContent=languageNames[path.split('.').pop().toLowerCase()]||'Plain Text';viewMode.classList.toggle('hidden', !isPreviewable(path));setView('code');render();source.focus()}
  function closeTab(path){const tab=tabs.get(path);if(tab?.dirty&&!confirm('文件有未保存修改，确定关闭吗？'))return;tabs.delete(path);const next=[...tabs.keys()][0];next?activate(next):(source.value='',activePath='',render())}
  async function persist(){const tab=tabs.get(activePath);if(!tab?.dirty)return;save.disabled=true;status.textContent='保存中…';try{await invoke('write-file-content',{path:activePath,content:source.value});tab.original=source.value;tab.content=source.value;tab.dirty=false;render()}catch(e){status.textContent='保存失败: '+e;save.disabled=false}}
  function find(dir=1){const q=findInput.value;if(!q){findCount.textContent='';return}const text=source.value,start=dir>0?source.selectionEnd:source.selectionStart-1,idx=dir>0?text.indexOf(q,start):text.lastIndexOf(q,start);const at=idx<0?(dir>0?text.indexOf(q):text.lastIndexOf(q)):idx;if(at>=0){source.focus();source.setSelectionRange(at,at+q.length);findCount.textContent=`${at+1}`}}
  document.getElementById('find-toggle').onclick=()=>findbar.classList.toggle('hidden');document.getElementById('find-next').onclick=()=>find(1);document.getElementById('find-prev').onclick=()=>find(-1);document.getElementById('replace-one').onclick=()=>{if(source.selectionStart!==source.selectionEnd)source.setRangeText(replaceInput.value);render();find(1)};document.getElementById('replace-all').onclick=()=>{if(findInput.value){source.value=source.value.split(findInput.value).join(replaceInput.value);render()}};
  save.onclick=persist;source.addEventListener('input',render);source.addEventListener('scroll',sync);source.addEventListener('click',updateCursor);source.addEventListener('keyup',updateCursor);source.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();persist()}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();findbar.classList.remove('hidden');findInput.focus()}if(e.key==='Tab'){e.preventDefault();source.setRangeText('  ',source.selectionStart,source.selectionEnd,'end');render()}});
  previewToggle.onclick = () => { setView('preview'); };
  codeToggle.onclick = () => { setView('code'); source.focus(); };
  terminalMenu.querySelectorAll('[data-terminal]').forEach(button => button.addEventListener('click', async () => {
    terminalMenu.classList.add('hidden');
    try { await invoke('open-system-terminal', { kind: button.dataset.terminal, path: activePath || initialPath, workspaceRoot: tabs.get(activePath)?.workspaceRoot || initialWorkspaceRoot }); status.textContent = '终端已启动'; }
    catch (e) { status.textContent = `终端启动失败: ${e}`; }
  }));
  if(listen) listen('code-editor-open',e=>openPath(e.payload[0], e.payload[1] || '')); openPath(initialPath);
  setInterval(()=>{for(const [path,tab] of tabs){if(tab.dirty)invoke('write-file-content',{path,content:tab.content}).then(()=>{tab.original=tab.content;tab.dirty=false;render()}).catch(()=>{})}},10000);
})();

