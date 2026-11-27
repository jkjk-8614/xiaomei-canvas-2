/* 小美画布 Next — PhotoCraft 同源桥接脚本（独立实现） */
(function () {
  'use strict';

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
  let lastExported = null;
  let pendingCanvasCapture = false;
  let readyNotified = false;
  let queuedOpenImage = null;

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
    const isPng = Boolean(
      blob &&
        (blob.type === 'image/png' ||
          /\.png$/i.test(downloadName) ||
          (blob.type.startsWith('image/') && pendingCanvasCapture)),
    );

    if (isPng && blob) {
      const cleanName = (downloadName || lastDocName || 'PS修图').replace(/\.[^.]+$/, '');
      const captureNow = pendingCanvasCapture;
      if (captureNow) pendingCanvasCapture = false;

      blobToBase64(blob)
        .then(function (pngBase64) {
          lastExported = { name: cleanName, pngBase64: pngBase64, ts: Date.now() };
          if (captureNow) {
            postToParent({
              type: 'xm-photocraft-exported',
              name: cleanName,
              pngBase64: pngBase64,
            });
          } else {
            postToParent({
              type: 'xm-photocraft-export-cached',
              name: cleanName,
            });
          }
        })
        .catch(function (err) {
          if (captureNow) {
            postToParent({ type: 'xm-photocraft-error', message: String(err) });
          }
        });

      if (captureNow) {
        // 回传画布时阻止多余浏览器下载弹窗
        return;
      }
    }
    return origAnchorClick.apply(this, arguments);
  };

  // 3. 将画布图片通过原生 DragEvent('drop') 注入 PhotoCraft 打开为新文档
  function dispatchImageDrop(name, mime, bytes) {
    const canvas = document.getElementById('photocraft_canvas');
    if (!canvas) return false;
    try {
      const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const safeName = name || '画布图片.png';
      lastDocName = safeName.replace(/\.[^.]+$/, '');
      const file = new File([buffer], safeName, { type: mime || 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);

      const common = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: Math.round(window.innerWidth * 0.5),
        clientY: Math.round(window.innerHeight * 0.5),
      };
      canvas.dispatchEvent(new DragEvent('dragenter', common));
      canvas.dispatchEvent(new DragEvent('dragover', common));
      canvas.dispatchEvent(new DragEvent('drop', common));
      postToParent({ type: 'xm-photocraft-image-opened', name: safeName });
      return true;
    } catch (err) {
      postToParent({ type: 'xm-photocraft-error', message: '打开画布图片失败：' + String(err) });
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
        if (queuedOpenImage) {
          const pending = queuedOpenImage;
          queuedOpenImage = null;
          dispatchImageDrop(pending.name, pending.mime, pending.bytes);
        }
      }, 450);
    }
  }

  window.addEventListener('DOMContentLoaded', function () {
    const observer = new MutationObserver(checkReady);
    observer.observe(document.body, { childList: true, subtree: false });
    checkReady();
  });

  // 5. 接收宿主父窗口指令
  window.addEventListener('message', function (event) {
    if (event.origin !== PARENT_ORIGIN) return;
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

    if (msg.type === 'xm-photocraft-request-save') {
      pendingCanvasCapture = true;
      const canvas = document.getElementById('photocraft_canvas');
      if (canvas) {
        try {
          canvas.focus();
        } catch {
          // ignore focus error
        }
      }
      // 通知宿主已进入自动接管状态；如用户在菜单触发快速导出为 PNG，会无缝回传画布
      window.setTimeout(function () {
        if (pendingCanvasCapture) {
          postToParent({
            type: 'xm-photocraft-awaiting-export',
            hasRecentExport: Boolean(lastExported),
            recentName: lastExported ? lastExported.name : '',
          });
        }
      }, 260);
      return;
    }

    if (msg.type === 'xm-photocraft-use-recent') {
      pendingCanvasCapture = false;
      if (lastExported) {
        postToParent({
          type: 'xm-photocraft-exported',
          name: lastExported.name,
          pngBase64: lastExported.pngBase64,
        });
      }
      return;
    }

    if (msg.type === 'xm-photocraft-cancel-save') {
      pendingCanvasCapture = false;
    }
  });
})();
