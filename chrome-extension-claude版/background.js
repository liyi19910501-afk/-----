/**
 * 即刻 → X 分发器 (Claude 版) — Background Service Worker
 *
 * 职责：
 *  1. 中转跨标签页数据（即刻端采集 → X 端消费）
 *  2. 跨域 fetch 即刻图片 → 转 base64 给 X 端注入
 *  3. 兜底：把图片下载到本地（用户可手动拖入 X）
 */

const PENDING_KEY = 'jtx_pending_payload';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // ===== 即刻端：暂存待投放数据 =====
  if (msg.type === 'stagePayload') {
    chrome.storage.session.set({ [PENDING_KEY]: msg.payload }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  // ===== X 端：取出并清空 =====
  if (msg.type === 'consumePayload') {
    chrome.storage.session.get(PENDING_KEY).then((res) => {
      const payload = res[PENDING_KEY] || null;
      if (payload) chrome.storage.session.remove(PENDING_KEY);
      sendResponse({ ok: true, payload });
    });
    return true;
  }

  // ===== X 端：跨域 fetch 图片 =====
  if (msg.type === 'fetchImage') {
    fetchImageAsBase64(msg.url)
      .then((data) => sendResponse({ ok: true, ...data }))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message || err) }));
    return true;
  }

  // ===== 兜底：下载图片到本地 =====
  if (msg.type === 'downloadImages') {
    downloadImagesFallback(msg.urls).then((count) => sendResponse({ ok: true, count }));
    return true;
  }

  // ===== 即刻端：打开 X 编辑页 =====
  if (msg.type === 'openX') {
    chrome.tabs.create({ url: msg.url, active: true }, (tab) => {
      sendResponse({ ok: true, tabId: tab && tab.id });
    });
    return true;
  }
});

/**
 * 跨域 fetch 一张图片，转成 dataUrl
 */
async function fetchImageAsBase64(url) {
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  const dataUrl = await blobToDataUrl(blob);
  return { dataUrl, mimeType: blob.type, size: blob.size };
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('FileReader 失败'));
    reader.readAsDataURL(blob);
  });
}

/**
 * 兜底：图片下载到本地（jike-to-x/ 目录）
 */
async function downloadImagesFallback(urls) {
  let count = 0;
  for (const url of urls) {
    try {
      const urlObj = new URL(url);
      const parts = urlObj.pathname.split('/');
      let filename = parts[parts.length - 1] || `jike_${Date.now()}.jpg`;
      if (!/\.(jpe?g|png|webp|gif)$/i.test(filename)) filename += '.jpg';

      await new Promise((resolve) => {
        chrome.downloads.download(
          { url, filename: `jike-to-x/${filename}`, conflictAction: 'uniquify' },
          (id) => { if (id) count++; resolve(); }
        );
      });
    } catch (err) {
      console.error('[即刻→X bg] 下载失败:', err);
    }
  }
  return count;
}
