/**
 * MultiChat Live Pro — Camada Mobile / App Android
 *
 * Carregado depois do app.js. Em telas pequenas (celular) troca a interface por
 * uma versão de toque: barra de navegação inferior, chats em abas deslizáveis,
 * menus em "bottom sheet" e menu de ações por chat.
 *
 * Dentro do app Android (window.MultichatAndroid existe) também integra com o
 * sistema: login em janela interna, botão voltar, tela sempre ligada, tela cheia,
 * salvar backup em arquivo, safe areas e vibração leve ao tocar.
 */
(function () {
  const Native = window.MultichatAndroid || null;
  const IS_APP = !!Native;
  const mq = window.matchMedia('(max-width: 760px), (max-height: 500px) and (pointer: coarse)');
  const isMobile = () => mq.matches;

  const html = document.documentElement;
  if (IS_APP) html.classList.add('is-app');

  const haptic = () => {
    try {
      if (Native && Native.haptic) Native.haptic();
      else if (navigator.vibrate) navigator.vibrate(8);
    } catch (e) {}
  };

  const proto = MultiChatApp.prototype;

  // --------------------------------------------------------------------------
  // Integrações nativas (somente no app Android)
  // --------------------------------------------------------------------------
  if (IS_APP) {
    // A Twitch exige que o "parent" seja exatamente o domínio da página.
    // No app ele é fixo, então ignora valores antigos vindos de backups do PC.
    proto.getTwitchParent = function () { return window.location.hostname; };

    // Login: abre uma janela interna do app que compartilha os cookies com os chats
    proto.loginChat = function (id) {
      const chat = this.chats.find(c => c.id === id);
      const loginUrl = chat && this.getLoginUrl(chat.type);
      if (!loginUrl) return;
      Native.openLogin(loginUrl, chat.type, `Entrar · ${this.getPlatformLabel(chat.type)}`);
      this.showToast(`Entre na sua conta ${this.getPlatformLabel(chat.type)} e toque em "Concluir". O chat recarrega sozinho.`, 'info', 5000);
    };

    // Chamado pelo app quando a janela de login fecha
    window.mcOnLoginClosed = (type) => {
      if (!window.app) return;
      window.app.chats.filter(c => c.type === type).forEach(c => window.app.reloadChat(c.id, true));
      window.app.showToast('Chat recarregado. Se ainda não der para digitar, toque em Entrar de novo.', 'success', 4000);
    };

    proto.openPopout = function (id) {
      const chat = this.chats.find(c => c.id === id);
      if (!chat) return;
      let url = chat.url;
      if (chat.type === 'yt') url = `https://www.youtube.com/live_chat?v=${chat.channel}`;
      else if (chat.type === 'tiktok') url = `https://www.tiktok.com/@${chat.channel}/live`;
      Native.openLogin(url, '', chat.name);
    };

    proto.toggleFullscreen = function () {
      const on = Native.toggleImmersive();
      this.showToast(on ? 'Tela cheia ativada. Deslize da borda para ver as barras.' : 'Tela cheia desativada.', 'info', 2200);
    };

    proto.exportConfig = function () {
      const data = {
        version: '2.0',
        exportedAt: new Date().toISOString(),
        settings: this.settings,
        wallpaper: this.wallpaper,
        chats: this.chats,
        presets: this.presets,
        savedChannels: this.savedChannels
      };
      Native.saveFile(`multichat_backup_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
    };
    window.mcOnFileSaved = (ok) => {
      if (window.app) window.app.showToast(ok ? 'Backup salvo com sucesso!' : 'Backup cancelado.', ok ? 'success' : 'info');
    };

    // Ícones da barra de status acompanham o tema (claro/escuro)
    const origTheme = proto.applyTheme;
    proto.applyTheme = function (theme) {
      origTheme.call(this, theme);
      try { Native.setLightTheme(theme === 'light'); } catch (e) {}
    };

    // Safe areas (barra de status / navegação) vindas do Android
    window.mcSetInsets = (top, right, bottom, left) => {
      const s = html.style;
      s.setProperty('--safe-top', top + 'px');
      s.setProperty('--safe-right', right + 'px');
      s.setProperty('--safe-bottom', bottom + 'px');
      s.setProperty('--safe-left', left + 'px');
    };
  }

  // Botão "voltar" do Android: fecha o que estiver aberto, na ordem certa
  window.mcHandleBack = () => {
    const sheet = document.querySelector('.m-sheet-overlay.active');
    if (sheet) { closeSheet(); return true; }
    const modal = document.querySelector('.modal-overlay.active');
    if (modal && window.app) { window.app.closeAllModals(); return true; }
    if (document.body.classList.contains('obs-mode') && window.app) { window.app.toggleOBSMode(); return true; }
    const active = document.activeElement;
    if (active && /INPUT|TEXTAREA/.test(active.tagName)) { active.blur(); return true; }
    return false;
  };

  // --------------------------------------------------------------------------
  // Bottom sheet genérico
  // --------------------------------------------------------------------------
  let sheetOverlay = null;
  function ensureSheet() {
    if (sheetOverlay) return sheetOverlay;
    sheetOverlay = document.createElement('div');
    sheetOverlay.className = 'm-sheet-overlay';
    sheetOverlay.innerHTML = `<div class="m-sheet" role="dialog" aria-modal="true"><div class="m-sheet-grip"></div><div class="m-sheet-content"></div></div>`;
    sheetOverlay.addEventListener('click', (e) => { if (e.target === sheetOverlay) closeSheet(); });

    // Arrastar para baixo fecha
    const sheet = sheetOverlay.querySelector('.m-sheet');
    let startY = null, dy = 0;
    sheet.addEventListener('touchstart', (e) => {
      const content = sheet.querySelector('.m-sheet-content');
      if (content.scrollTop > 0) { startY = null; return; }
      startY = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
      if (startY === null) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      sheet.style.transform = `translateY(${dy}px)`;
      sheet.style.transition = 'none';
    }, { passive: true });
    sheet.addEventListener('touchend', () => {
      if (startY === null) return;
      sheet.style.transition = '';
      sheet.style.transform = '';
      if (dy > 90) closeSheet();
      startY = null;
    });

    document.body.appendChild(sheetOverlay);
    return sheetOverlay;
  }

  function openSheet(contentHTML) {
    const ov = ensureSheet();
    ov.querySelector('.m-sheet-content').innerHTML = contentHTML;
    ov.querySelector('.m-sheet-content').scrollTop = 0;
    requestAnimationFrame(() => ov.classList.add('active'));
  }

  function closeSheet() {
    if (sheetOverlay) sheetOverlay.classList.remove('active');
  }

  const ICONS = {
    chats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    notes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>',
    save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    obs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 4v6h-6"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
    popout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-2l-3-3V5a2 2 0 0 0-4 0v7l-3 3v2z"/></svg>',
    login: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    swipe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M2 8v8M22 8v8"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="7" rx="1.5"/><rect x="3" y="14" width="18" height="7" rx="1.5"/></svg>',
    split: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="18" rx="1.5"/><rect x="14" y="3" width="7" height="18" rx="1.5"/></svg>',
    awake: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>'
  };
  const icon = (name) => `<span class="m-ico">${ICONS[name] || ''}</span>`;

  // --------------------------------------------------------------------------
  // Barra inferior, abas de chats e cabeçalho compacto
  // --------------------------------------------------------------------------
  function buildChrome(appInstance) {
    // Barra de navegação inferior
    const nav = document.createElement('nav');
    nav.className = 'm-bottom-nav';
    nav.setAttribute('aria-label', 'Navegação');
    nav.innerHTML = `
      <button class="m-nav-btn active" data-nav="chats">${icon('chats')}<span>Chats</span></button>
      <button class="m-nav-btn" data-nav="canais">${icon('star')}<span>Canais</span></button>
      <button class="m-nav-add" data-nav="add" aria-label="Adicionar chat">${icon('plus')}</button>
      <button class="m-nav-btn" data-nav="presets">${icon('bookmark')}<span>Presets</span></button>
      <button class="m-nav-btn" data-nav="mais">${icon('more')}<span>Mais</span></button>
    `;
    nav.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-nav]');
      if (!btn) return;
      haptic();
      const a = window.app;
      closeSheet();
      switch (btn.dataset.nav) {
        case 'chats': a.closeAllModals(); break;
        case 'canais': a.closeAllModals(); a.openChannelsMemoryModal(); break;
        case 'add': a.closeAllModals(); a.openAddModal(); break;
        case 'presets': a.closeAllModals(); a.openPresetModal(); break;
        case 'mais': a.closeAllModals(); openMoreSheet(); break;
      }
    });
    document.body.appendChild(nav);

    // Abas com os chats abertos (navegação rápida entre chats no modo deslizar)
    const tabs = document.createElement('div');
    tabs.className = 'm-chat-tabs';
    tabs.id = 'm-chat-tabs';
    const main = document.querySelector('.main-content');
    main.parentNode.insertBefore(tabs, main);
    tabs.addEventListener('click', (e) => {
      const t = e.target.closest('[data-chat]');
      if (!t) return;
      haptic();
      scrollToChat(t.dataset.chat);
    });

    // Botão de busca rápida no cabeçalho do celular (foca a barra de link)
    const headerActions = document.querySelector('.header-actions');
    if (headerActions) {
      const themeBtn = document.createElement('button');
      themeBtn.className = 'btn btn-icon-only m-only';
      themeBtn.title = 'Mudar tema';
      themeBtn.innerHTML = icon('moon');
      themeBtn.addEventListener('click', () => { haptic(); window.app.cycleTheme(); });
      headerActions.insertBefore(themeBtn, headerActions.firstChild);
    }

    // Atualiza qual nav está ativa conforme o modal aberto
    const syncNav = () => {
      const open = document.querySelector('.modal-overlay.active');
      let key = 'chats';
      if (open) {
        if (open.id === 'modal-channels-memory') key = 'canais';
        else if (open.id === 'modal-presets') key = 'presets';
        else if (open.id === 'modal-add-chat') key = '';
        else key = 'mais';
      } else if (sheetOverlay && sheetOverlay.classList.contains('active')) {
        key = 'mais';
      }
      nav.querySelectorAll('.m-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.nav === key));
    };
    new MutationObserver(syncNav).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  function layoutKind(layout) {
    if (layout === '1') return 'list';
    if (layout === '2') return 'split';
    return 'swipe';
  }

  function openMoreSheet() {
    const a = window.app;
    const kind = layoutKind(a.settings.layout);
    const timerOn = a.timer && a.timer.visible;
    const awake = a.settings.keepAwake !== false;
    openSheet(`
      <div class="m-sheet-title">Visualização dos chats</div>
      <div class="m-segment">
        <button class="${kind === 'swipe' ? 'active' : ''}" data-act="layout-auto">${icon('swipe')}<span>Deslizar</span></button>
        <button class="${kind === 'list' ? 'active' : ''}" data-act="layout-1">${icon('list')}<span>Lista</span></button>
        <button class="${kind === 'split' ? 'active' : ''}" data-act="layout-2">${icon('split')}<span>Lado a lado</span></button>
      </div>

      <div class="m-sheet-title">Ferramentas</div>
      <div class="m-grid">
        <button data-act="notes">${icon('notes')}<span>Notas</span></button>
        <button data-act="timer" class="${timerOn ? 'is-on' : ''}">${icon('clock')}<span>Cronômetro</span></button>
        <button data-act="theme">${icon('moon')}<span>Tema</span></button>
        <button data-act="wallpaper">${icon('image')}<span>Wallpaper</span></button>
        <button data-act="fullscreen">${icon('expand')}<span>Tela cheia</span></button>
        ${IS_APP ? `<button data-act="awake" class="${awake ? 'is-on' : ''}">${icon('awake')}<span>Tela ligada</span></button>` : `<button data-act="obs">${icon('obs')}<span>Modo OBS</span></button>`}
        <button data-act="save-preset">${icon('save')}<span>Salvar preset</span></button>
        <button data-act="settings">${icon('gear')}<span>Ajustes</span></button>
      </div>

      <div class="m-list">
        <button data-act="about">${icon('info')}<span>Sobre & dicas</span></button>
        <button data-act="clear" class="danger">${icon('trash')}<span>Limpar todos os chats</span></button>
      </div>
    `);
    bindSheetActions({
      'layout-auto': () => { a.applyLayout('auto'); closeSheet(); },
      'layout-1': () => { a.applyLayout('1'); closeSheet(); },
      'layout-2': () => { a.applyLayout('2'); closeSheet(); },
      notes: () => { closeSheet(); a.openScratchpadModal(); },
      timer: () => { closeSheet(); a.toggleTimerWidget(); },
      theme: () => { a.cycleTheme(); },
      wallpaper: () => { closeSheet(); a.openWallpaperModal(); },
      fullscreen: () => { closeSheet(); a.toggleFullscreen(); },
      awake: (btn) => {
        a.settings.keepAwake = !(a.settings.keepAwake !== false);
        a.saveJSON(a.STORAGE_KEYS.SETTINGS, a.settings);
        Native.setKeepAwake(a.settings.keepAwake);
        btn.classList.toggle('is-on', a.settings.keepAwake);
        a.showToast(a.settings.keepAwake ? 'A tela vai ficar ligada enquanto o app estiver aberto.' : 'A tela pode apagar normalmente.', 'info', 2500);
      },
      obs: () => { closeSheet(); a.toggleOBSMode(); },
      'save-preset': () => { closeSheet(); a.saveCurrentAsPreset(); },
      settings: () => { closeSheet(); a.openSettingsModal(); },
      about: () => { closeSheet(); a.openAboutModal(); },
      clear: () => { closeSheet(); a.clearAllChats(); }
    });
  }

  function bindSheetActions(map) {
    const content = sheetOverlay.querySelector('.m-sheet-content');
    content.onclick = (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn || !map[btn.dataset.act]) return;
      haptic();
      map[btn.dataset.act](btn);
    };
  }

  function openChatSheet(id) {
    const a = window.app;
    const chat = a.chats.find(c => c.id === id);
    if (!chat) return;
    const zoom = chat.zoom || 100;
    const canLogin = !!a.getLoginUrl(chat.type);
    openSheet(`
      <div class="m-chat-sheet-head" data-platform="${chat.type}">
        <span class="chat-avatar-dot ${chat.type}"></span>
        <div>
          <div class="m-chat-sheet-name">${a.escapeHTML(chat.name)}</div>
          <div class="m-chat-sheet-sub">${a.getPlatformLabel(chat.type)}</div>
        </div>
      </div>

      <div class="m-zoom-row">
        <span>Tamanho do texto</span>
        <div class="m-zoom-ctrl">
          <button data-act="zoom-out" aria-label="Diminuir">−</button>
          <button data-act="zoom-reset" class="m-zoom-val">${zoom}%</button>
          <button data-act="zoom-in" aria-label="Aumentar">+</button>
        </div>
      </div>

      <div class="m-list">
        ${canLogin ? `<button data-act="login">${icon('login')}<span>Entrar na conta para mandar mensagens</span></button>` : ''}
        ${chat.type === 'yt' ? `<button data-act="yt-live">${icon('edit')}<span>Trocar a live do YouTube</span></button>` : ''}
        <button data-act="reload">${icon('reload')}<span>Recarregar chat</span></button>
        <button data-act="rename">${icon('edit')}<span>Renomear</span></button>
        <button data-act="pin" class="${chat.isPinned ? 'is-on' : ''}">${icon('pin')}<span>${chat.isPinned ? 'Desafixar' : 'Fixar no início'}</span></button>
        <button data-act="popout">${icon('popout')}<span>${IS_APP ? 'Abrir em tela inteira' : 'Abrir em nova janela'}</span></button>
      </div>

      <div class="m-segment m-move">
        <button data-act="move-left">${icon('left')}<span>Mover p/ trás</span></button>
        <button data-act="move-right">${icon('right')}<span>Mover p/ frente</span></button>
      </div>

      <div class="m-list">
        <button data-act="remove" class="danger">${icon('close')}<span>Fechar este chat</span></button>
      </div>
    `);
    const refreshZoom = () => {
      const val = sheetOverlay.querySelector('.m-zoom-val');
      const c = a.chats.find(x => x.id === id);
      if (val && c) val.textContent = `${c.zoom || 100}%`;
    };
    bindSheetActions({
      'zoom-out': () => { a.adjustZoom(id, -10); refreshZoom(); },
      'zoom-in': () => { a.adjustZoom(id, 10); refreshZoom(); },
      'zoom-reset': () => { a.adjustZoom(id, 0); refreshZoom(); },
      login: () => { closeSheet(); a.loginChat(id); },
      'yt-live': () => { closeSheet(); a.updateYouTubeChatLive(id); },
      reload: () => { closeSheet(); a.reloadChat(id); },
      rename: () => { closeSheet(); a.renameChat(id); },
      pin: () => { closeSheet(); a.togglePinChat(id); },
      popout: () => { closeSheet(); a.openPopout(id); },
      'move-left': () => { a.moveChat(id, -1); setTimeout(() => scrollToChat(id, false), 50); },
      'move-right': () => { a.moveChat(id, 1); setTimeout(() => scrollToChat(id, false), 50); },
      remove: () => { closeSheet(); a.removeChat(id); }
    });
  }

  // --------------------------------------------------------------------------
  // Abas de chats + rolagem por página
  // --------------------------------------------------------------------------
  let activeChatId = null;

  function scrollToChat(id, smooth = true) {
    const box = document.getElementById(`box-${id}`);
    const grid = document.getElementById('grid');
    if (!box || !grid) return;
    activeChatId = id;
    const kind = layoutKind(window.app.settings.layout);
    if (kind === 'swipe') {
      grid.scrollTo({ left: box.offsetLeft - grid.offsetLeft, behavior: smooth ? 'smooth' : 'auto' });
    } else {
      box.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    }
    markActiveTab();
  }

  function markActiveTab() {
    const tabs = document.getElementById('m-chat-tabs');
    if (!tabs) return;
    tabs.querySelectorAll('[data-chat]').forEach(t => {
      const on = t.dataset.chat === activeChatId;
      t.classList.toggle('active', on);
      if (on) t.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    });
  }

  function renderTabs(a) {
    const tabs = document.getElementById('m-chat-tabs');
    if (!tabs) return;
    const ordered = a.getDisplayOrder();
    document.body.classList.toggle('m-has-chats', ordered.length > 0);
    if (!ordered.some(c => c.id === activeChatId)) activeChatId = ordered[0] ? ordered[0].id : null;
    tabs.innerHTML = ordered.map(c => `
      <button class="m-chat-tab ${c.id === activeChatId ? 'active' : ''}" data-chat="${c.id}" data-platform="${c.type}">
        <span class="chat-avatar-dot ${c.type}"></span>
        <span class="m-chat-tab-name">${a.escapeHTML(c.name)}</span>
      </button>
    `).join('');
  }

  function bindGridScroll() {
    const grid = document.getElementById('grid');
    if (!grid) return;
    let raf = null;
    grid.addEventListener('scroll', () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        if (!isMobile() || layoutKind(window.app.settings.layout) !== 'swipe') return;
        const boxes = [...grid.querySelectorAll(':scope > .chat-box')];
        const center = grid.scrollLeft + grid.clientWidth / 2 + grid.offsetLeft;
        let best = null, bestDist = Infinity;
        boxes.forEach(b => {
          const mid = b.offsetLeft + b.offsetWidth / 2;
          const d = Math.abs(mid - center);
          if (d < bestDist) { bestDist = d; best = b; }
        });
        if (best && best.dataset.id !== activeChatId) {
          activeChatId = best.dataset.id;
          markActiveTab();
        }
      });
    }, { passive: true });
  }

  // --------------------------------------------------------------------------
  // Ganchos no app principal
  // --------------------------------------------------------------------------
  const origHeader = proto.chatHeaderHTML;
  proto.chatHeaderHTML = function (chat) {
    const base = origHeader.call(this, chat);
    // Botão "⋯" que abre o menu do chat (aparece só no celular)
    return base.replace(
      /<button class="control-btn close-btn"/,
      `<button class="control-btn m-more-btn" title="Opções do chat" onclick="app.openChatMenu('${chat.id}')">${ICONS.more}</button>
        <button class="control-btn close-btn"`
    );
  };

  proto.openChatMenu = function (id) { haptic(); openChatSheet(id); };

  const origRender = proto.renderChats;
  proto.renderChats = function () {
    origRender.call(this);
    renderTabs(this);
  };

  const origAdd = proto.addChat;
  proto.addChat = function (...args) {
    const before = new Set(this.chats.map(c => c.id));
    const result = origAdd.apply(this, args);
    const added = this.chats.find(c => !before.has(c.id));
    if (added && isMobile()) {
      haptic();
      setTimeout(() => scrollToChat(added.id), 120);
    }
    return result;
  };

  const origLayout = proto.applyLayout;
  proto.applyLayout = function (layout) {
    origLayout.call(this, layout);
    document.body.dataset.mLayout = layoutKind(layout);
    if (activeChatId) setTimeout(() => scrollToChat(activeChatId, false), 30);
  };

  // --------------------------------------------------------------------------
  // Inicialização
  // --------------------------------------------------------------------------
  document.addEventListener('DOMContentLoaded', () => {
    // Espera o app principal ser criado (ele também escuta DOMContentLoaded)
    setTimeout(() => {
      const a = window.app;
      if (!a) return;
      buildChrome(a);
      bindGridScroll();
      document.body.dataset.mLayout = layoutKind(a.settings.layout);
      renderTabs(a);

      // Placeholder mais curto no celular
      const qi = document.getElementById('quick-input');
      if (qi) {
        const full = qi.placeholder;
        const syncPh = () => { qi.placeholder = isMobile() ? 'Cole o link da live ou o canal' : full; };
        syncPh();
        mq.addEventListener('change', syncPh);
      }

      if (IS_APP) {
        document.body.classList.add('is-app');
        Native.setKeepAwake(a.settings.keepAwake !== false);
        if (a.settings.obsMode) a.toggleOBSMode();
        if (Native.ready) Native.ready();
      }

      // Teclado virtual aberto: esconde a barra inferior para sobrar espaço
      if (window.visualViewport) {
        let baseW = window.innerWidth;
        let baseH = window.visualViewport.height;
        window.visualViewport.addEventListener('resize', () => {
          const vv = window.visualViewport;
          if (Math.abs(window.innerWidth - baseW) > 40) { baseW = window.innerWidth; baseH = vv.height; }
          baseH = Math.max(baseH, vv.height);
          const typing = document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName);
          document.body.classList.toggle('m-keyboard', typing && vv.height < baseH * 0.78);
        });
        document.addEventListener('focusout', () => setTimeout(() => {
          if (!document.activeElement || !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) document.body.classList.remove('m-keyboard');
        }, 100));
      }
    }, 0);
  });

  // Links externos colados (ex: compartilhar link da live para o app)
  window.mcAddFromShare = (text) => {
    if (!window.app || !text) return;
    const match = String(text).match(/https?:\/\/\S+/);
    const input = match ? match[0] : String(text).trim();
    window.app.closeAllModals();
    window.app.addChat({ type: 'auto', input });
  };
})();
