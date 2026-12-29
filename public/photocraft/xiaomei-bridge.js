/* 小美画布 Next — PhotoCraft 同源桥接脚本（独立实现） */
(function () {
  'use strict';

  // 编辑器会截断冒泡。在捕获阶段仅取消强制刷新，保留 PhotoCraft 的“填充”快捷键。
  window.addEventListener('keydown', function (event) {
    if (event.key === 'F5' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
    }
  }, true);

  // 1. 在 WASM 启动前固定简体中文语言偏好，并预设 PhotoCraft 首次默认简体中文 + 浅色经典工作区
  try {
    const langList = ['zh-CN', 'zh', 'en-US', 'en'];
    Object.defineProperty(navigator, 'languages', {
      get: function () {
        return langList;
      },
      configurable: true,
    });
    Object.defineProperty(navigator, 'language', {
      get: function () {
        return 'zh-CN';
      },
      configurable: true,
    });
    if (window.Navigator && window.Navigator.prototype) {
      Object.defineProperty(window.Navigator.prototype, 'languages', {
        get: function () {
          return langList;
        },
        configurable: true,
      });
      Object.defineProperty(window.Navigator.prototype, 'language', {
        get: function () {
          return 'zh-CN';
        },
        configurable: true,
      });
    }
  } catch {
    // 某些严格环境不允许覆写 navigator 属性，回退偏好配置
  }

  try {
    const PREF_KEY = 'photocraft.preferences';
    const INIT_MARK = 'xiaomei.photocraft.defaults.v3';
    if (!window.localStorage.getItem(INIT_MARK)) {
      let existing = {};
      const raw = window.localStorage.getItem(PREF_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') existing = parsed;
        } catch {
          existing = {};
        }
      }
      const nextInterface = Object.assign({}, existing.interface || {}, {
        theme: 'proLight',
        lightTheme: 'proLight',
        darkTheme: 'pro',
        language: 'zh-hans',
      });
      delete nextInterface.appearanceMode;
      const nextPrefs = Object.assign({}, existing, {
        general: Object.assign({}, existing.general || {}, {
          autoShowHomeScreen: false,
        }),
        interface: nextInterface,
      });
      window.localStorage.setItem(PREF_KEY, JSON.stringify(nextPrefs));
      window.localStorage.setItem(INIT_MARK, '1');
    }
  } catch {
    // 忽略 localStorage 不可用环境
  }

  const PARENT_ORIGIN = window.location.origin;
  const blobRegistry = new Map();
  let lastDocName = 'PS修图';
  // PhotoCraft 的文件导出与图层导出是两个命令。为整份文档保留一个备用快捷键。
  const exportCommand = 'file.export.quickExportAsPng';
  const exportShortcut = 'Cmd+Alt+Shift+Q';
  let exportReady = false;
  try {
    const prefs = JSON.parse(localStorage.getItem('photocraft.preferences') || '{}');
    const shortcuts = prefs.alternateShortcuts ??= {};
    const keys = shortcuts[exportCommand] ??= [];
    if (!keys.includes(exportShortcut)) keys.push(exportShortcut);
    localStorage.setItem('photocraft.preferences', JSON.stringify(prefs));
    exportReady = true;
  } catch {
    // 保留无法解析的用户配置。
  }
  let capture = null;

  function requestPng(id, type) {
    const canvas = document.getElementById('photocraft_canvas');
    const request = { id, type };
    if (!canvas || !exportReady || capture) {
      postToParent({ ...request, error: '暂时无法导出，请重新打开修图工作区。' });
      return;
    }
    capture = request;
    request.timer = window.setTimeout(function () {
      if (capture !== request) return;
      capture = null;
      postToParent({ id, type, error: '未收到 PNG，请确认已打开文档并完成当前编辑后重试。' });
    }, 15000);
    canvas.focus({ preventScroll: true });
    for (const event of ['keydown', 'keyup']) {
      canvas.dispatchEvent(new KeyboardEvent(event, {
        key: 'q', code: 'KeyQ', keyCode: 81, which: 81,
        ctrlKey: true, altKey: true, shiftKey: true, bubbles: true, cancelable: true,
      }));
    }
  }
  let readyNotified = false;
  let queuedOpenImage = null;
  let desiredHostTheme = 'light';
  let lastAppliedBrightness = 0; // PhotoCraft Web 启动时默认处于 BRIGHTNESSES[0] (Pro)
  let themeSyncToken = 0;

  function readInitialHostTheme() {
    try {
      const param = new URLSearchParams(window.location.search).get('theme');
      if (param === 'dark' || param === 'soft' || param === 'paper' || param === 'light' || param === 'pink') {
        return param;
      }
      if (window.parent && window.parent !== window && window.parent.document) {
        const parentTheme = window.parent.document.documentElement.dataset.theme;
        if (parentTheme === 'dark' || parentTheme === 'soft' || parentTheme === 'paper' || parentTheme === 'light' || parentTheme === 'pink') {
          return parentTheme;
        }
      }
    } catch {
      // 忽略跨域读取
    }
    return 'light';
  }

  desiredHostTheme = readInitialHostTheme();
  try {
    document.documentElement.dataset.xmTheme = desiredHostTheme;
  } catch {
    // ignore
  }

  // 小美皮肤映射到 PhotoCraft 原生 4 档亮度 (0=Pro深色, 1=ProMedium, 2=ProLightGray柔和灰, 3=ProLight纯净浅白)
  function targetBrightnessFor(themeMode) {
    if (themeMode === 'dark') return 0;
    if (themeMode === 'soft') return 2;
    return 3; // light / paper -> ProLight 浅白主题
  }

  function dispatchBrightnessStep(lighter) {
    const canvas = document.getElementById('photocraft_canvas');
    if (!canvas) return;
    const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
    const key = lighter ? 'F2' : 'F1';
    const keyCode = lighter ? 113 : 112;
    const init = {
      key: key,
      code: key,
      keyCode: keyCode,
      which: keyCode,
      shiftKey: true,
      ctrlKey: !isMac,
      metaKey: isMac,
      altKey: false,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    const active = document.activeElement;
    const typingInInput =
      active &&
      active !== canvas &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
    if (!typingInInput) {
      try {
        canvas.focus({ preventScroll: true });
      } catch {
        // ignore focus error
      }
    }
    const target = typingInInput ? window : canvas;
    target.dispatchEvent(new KeyboardEvent('keydown', init));
    window.setTimeout(function () {
      target.dispatchEvent(new KeyboardEvent('keyup', init));
    }, 18);
  }

  function syncPhotoCraftTheme(themeMode, forceConverge) {
    if (themeMode === 'dark' || themeMode === 'soft' || themeMode === 'paper' || themeMode === 'light' || themeMode === 'pink') {
      desiredHostTheme = themeMode;
    }
    try {
      document.documentElement.dataset.xmTheme = desiredHostTheme;
    } catch {
      // ignore
    }
    if (!readyNotified) return;

    const targetLevel = targetBrightnessFor(desiredHostTheme);
    const steps = [];
    if (forceConverge) {
      if (targetLevel === 0) {
        steps.push(false, false, false);
      } else if (targetLevel === 3) {
        steps.push(true, true, true);
      } else {
        // 目标为 2 (ProLightGray)：先升到顶 (3) 再降 1 级确保严格收敛
        steps.push(true, true, true, false);
      }
    } else if (targetLevel !== lastAppliedBrightness) {
      if (targetLevel === 0) {
        steps.push(false, false, false);
      } else if (targetLevel === 3) {
        steps.push(true, true, true);
      } else {
        steps.push(true, true, true, false);
      }
    }

    lastAppliedBrightness = targetLevel;
    if (steps.length === 0) return;

    const myToken = ++themeSyncToken;
    function runStep(index) {
      if (myToken !== themeSyncToken || index >= steps.length) return;
      dispatchBrightnessStep(steps[index]);
      window.setTimeout(function () {
        runStep(index + 1);
      }, 65);
    }
    runStep(0);
  }

  function postToParent(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, PARENT_ORIGIN);
      }
    } catch {
      // 忽略跨域或已卸载窗口异常
    }
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = function () {
        reject(new Error('无法读取导出图像数据'));
      };
      reader.readAsDataURL(blob);
    });
  }

  // 2. 轻量包裹 URL.createObjectURL 与 <a download>.click()，无缝接管 PNG 导出回传画布
  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function (obj) {
    const url = origCreateObjectURL(obj);
    if (obj instanceof Blob && (obj.type.startsWith('image/') || obj.type === '' || obj.type === 'application/octet-stream')) {
      blobRegistry.set(url, obj);
      if (blobRegistry.size > 16) {
        const oldest = blobRegistry.keys().next().value;
        if (oldest) blobRegistry.delete(oldest);
      }
    }
    return url;
  };

  const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = function (url) {
    window.setTimeout(function () {
      blobRegistry.delete(url);
    }, 3000);
    return origRevokeObjectURL(url);
  };

  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const href = this.getAttribute('href') || this.href || '';
    const downloadName = this.getAttribute('download') || this.download || '';
    const blob = blobRegistry.get(href);
    if (!capture || !blob || !downloadName) return origAnchorClick.apply(this, arguments);
    const { id, type, timer } = capture;
    capture = null;
    window.clearTimeout(timer);
    if (blob.type !== 'image/png' && !/\.png$/i.test(downloadName)) {
      postToParent({ type, id, error: '请将 PhotoCraft 快速导出格式设为 PNG。' });
      return;
    }
    const name = (downloadName || lastDocName).replace(/\.[^.]+$/, '');
    blobToBase64(blob)
      .then(pngBase64 => postToParent({ type, id, name, pngBase64 }))
      .catch(err => postToParent({ type, id, error: String(err) }));
  };

  // PhotoCraft 根据落点打开文件或将其置入活动文档。
  function dispatchImageDrop(name, mime, bytes, placement) {
    const canvas = document.getElementById('photocraft_canvas');
    if (!canvas) return false;
    try {
      const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const safeName = name || '画布图片.png';
      if (!placement) lastDocName = safeName.replace(/\.[^.]+$/, '');
      const file = new File([buffer], safeName, { type: mime || 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);

      const common = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        // 在编辑器顶部派发打开文件的拖放，避开活动文档的置入区域。
        clientX: placement?.x ?? 0,
        clientY: placement?.y ?? 0,
      };
      if (placement) canvas.focus({ preventScroll: true });
      canvas.dispatchEvent(new DragEvent('dragenter', common));
      canvas.dispatchEvent(new DragEvent('dragover', common));
      canvas.dispatchEvent(new DragEvent('drop', common));
      if (!placement) postToParent({ type: 'xm-photocraft-image-opened', name: safeName });
      return true;
    } catch (err) {
      if (!placement) postToParent({ type: 'xm-photocraft-error', message: '打开画布图片失败：' + String(err) });
      return false;
    }
  }

  // 4. 侦测 PhotoCraft WASM 首帧启动完成（#photocraft_loading 被移除）
  function checkReady() {
    if (readyNotified) return;
    if (!document.getElementById('photocraft_loading')) {
      readyNotified = true;
      window.setTimeout(function () {
        postToParent({ type: 'xm-photocraft-ready' });
        // 首帧稳定后立即同步小美画布当前外观主题（覆盖上游 web 入口默认的深色初始化）
        syncPhotoCraftTheme(desiredHostTheme, true);
        if (queuedOpenImage) {
          const pending = queuedOpenImage;
          queuedOpenImage = null;
          dispatchImageDrop(pending.name, pending.mime, pending.bytes);
        }
      }, 180);
    }
  }

  window.addEventListener('DOMContentLoaded', function () {
    const observer = new MutationObserver(checkReady);
    observer.observe(document.body, { childList: true, subtree: false });
    checkReady();
  });

  // 5. 接收宿主父窗口指令
  window.addEventListener('message', function (event) {
    if (event.origin !== PARENT_ORIGIN || event.source !== window.parent) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'xm-photocraft-open-image') {
      if (readyNotified) {
        dispatchImageDrop(msg.name, msg.mime, msg.bytes);
      } else {
        queuedOpenImage = { name: msg.name, mime: msg.mime, bytes: msg.bytes };
      }
      return;
    }

    if (msg.type === 'xm-photocraft-request-save' && typeof msg.id === 'string') {
      requestPng(msg.id, 'xm-photocraft-exported');
      return;
    }

    if (msg.type === 'xm-photocraft-request-fill' && typeof msg.id === 'string') {
      requestPng(msg.id, 'xm-photocraft-fill-source');
      return;
    }

    if (msg.type === 'xm-photocraft-cancel-fill' && capture && msg.id === capture.id) {
      window.clearTimeout(capture.timer);
      capture = null;
      return;
    }

    if (msg.type === 'xm-photocraft-place-fill' && msg.bytes instanceof ArrayBuffer && Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
      const sent = dispatchImageDrop(msg.name, 'image/png', msg.bytes, msg);
      postToParent({ type: 'xm-photocraft-fill-sent', id: msg.id, error: sent ? undefined : '无法将填充结果送入 PhotoCraft' });
      return;
    }

    if (msg.type === 'xm-photocraft-sync-theme' && typeof msg.themeMode === 'string') {
      syncPhotoCraftTheme(msg.themeMode, false);
      return;
    }
  });
})();
