/**
 * 即刻 → X 分发器 (Claude 版) — X 端投放脚本
 *
 * X compose 页打开后：
 *  1. 从 background.session storage 取出待投放数据
 *  2. 等编辑器渲染好
 *  3. 自动填入完整文字（execCommand insertText，不截断）
 *  4. 跨域 fetch 即刻图片 → File → DataTransfer paste 到 X
 *  5. 用户只需检查 + 按发送
 */

(function () {
  'use strict';
  if (window.__jtxXInjected) return;
  window.__jtxXInjected = true;

  console.log('[即刻→X Claude] X 端已加载');

  // ===== Toast =====
  function showToast(msg, duration = 4000, type = 'info') {
    let toast = document.querySelector('.jtx-x-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'jtx-x-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.dataset.type = type;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), duration);
  }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // ===== 等待 X 编辑器渲染 =====
  async function waitForEditor(timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const editor =
        document.querySelector('[data-testid="tweetTextarea_0"]') ||
        document.querySelector('div[role="textbox"][contenteditable="true"]');
      if (editor) return editor;
      await sleep(200);
    }
    return null;
  }

  // ===== 填入文字 =====
  async function fillText(editor, text) {
    editor.focus();
    await sleep(150);

    // 关键：先把编辑器现有内容全选（paste 会替换选中内容，避免双插）
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (err) {
      console.warn('[X] selectAll 失败:', err);
    }

    // 用 paste 注入文字（React/Draft.js 友好，单次处理）
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const evt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      editor.dispatchEvent(evt);
      await sleep(120);
      // 验证：编辑器内容里能找到我们的文字
      const got = editor.innerText || editor.textContent || '';
      if (got.includes(text.slice(0, Math.min(15, text.length)))) {
        return true;
      }
    } catch (err) {
      console.warn('[X] paste 事件失败:', err);
    }

    // 兜底：execCommand insertText（不验证返回值，避免误判走双路径）
    try {
      document.execCommand('insertText', false, text);
      return true;
    } catch (err) {
      console.warn('[X] insertText 失败:', err);
    }

    return false;
  }

  // ===== 注入图片到 X =====
  async function injectImages(editor, imageUrls) {
    if (!imageUrls || imageUrls.length === 0) return { ok: 0, fail: 0 };

    const files = [];
    let failCount = 0;
    const limit = Math.min(imageUrls.length, 4); // X 最多 4 张

    for (let i = 0; i < limit; i++) {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'fetchImage', url: imageUrls[i] });
        if (!res || !res.ok) {
          console.warn('[X] 图片下载失败:', imageUrls[i], res && res.error);
          failCount++;
          continue;
        }
        const file = dataUrlToFile(res.dataUrl, `image_${i + 1}`);
        if (file) files.push(file);
        else failCount++;
      } catch (err) {
        console.warn('[X] fetchImage 异常:', err);
        failCount++;
      }
    }

    if (files.length === 0) return { ok: 0, fail: failCount };

    try {
      const dt = new DataTransfer();
      files.forEach((f) => dt.items.add(f));
      const evt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      editor.focus();
      await sleep(100);
      editor.dispatchEvent(evt);
      return { ok: files.length, fail: failCount };
    } catch (err) {
      console.error('[X] paste 图片失败:', err);
      return { ok: 0, fail: imageUrls.length };
    }
  }

  function dataUrlToFile(dataUrl, name) {
    try {
      const [head, body] = dataUrl.split(',');
      const mime = head.match(/:(.*?);/)[1];
      const bstr = atob(body);
      const u8 = new Uint8Array(bstr.length);
      for (let i = 0; i < bstr.length; i++) u8[i] = bstr.charCodeAt(i);
      const ext = (mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      return new File([u8], `${name}.${ext}`, { type: mime });
    } catch (err) {
      console.error('[X] dataUrl 转 File 失败:', err);
      return null;
    }
  }

  // ===== 主流程 =====
  async function run() {
    // 取暂存数据
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'consumePayload' });
    } catch (err) {
      return; // background 未就绪
    }
    if (!res || !res.payload) return; // 没有待投放
    const { text, images, videos, autoFill, imageMode } = res.payload;
    if (!autoFill) return;

    showToast('🚀 正在帮你填充内容...', 8000);

    const editor = await waitForEditor();
    if (!editor) {
      showToast('⚠️ 没找到 X 发帖框，请手动 Ctrl+V', 6000, 'warn');
      return;
    }

    // 1. 文字
    const textOk = await fillText(editor, text);
    if (!textOk) {
      showToast('⚠️ 文字填充失败，请手动 Ctrl+V', 5000, 'warn');
      return;
    }

    // 2. 图片
    let imgInfo = '';
    if (imageMode === 'auto' && images && images.length > 0) {
      showToast(`🖼️ 正在下载 ${images.length} 张图...`, 6000);
      const { ok, fail } = await injectImages(editor, images);
      if (ok > 0) imgInfo = ` · ${ok} 张图已注入`;
      if (fail > 0) imgInfo += `（${fail} 张失败）`;
    } else if (imageMode === 'download' && images && images.length > 0) {
      chrome.runtime.sendMessage({ type: 'downloadImages', urls: images });
      imgInfo = ` · ${images.length} 张图已下载到本地`;
    }

    // 3. 视频：一律下载到本地（X 粘贴注入对视频不可靠）
    let vidInfo = '';
    if (videos && videos.length > 0) {
      const downloadable = videos.filter((v) => v.url).map((v) => v.url);
      const blobOnly = videos.filter((v) => !v.url).length;
      if (downloadable.length > 0) {
        chrome.runtime.sendMessage({ type: 'downloadImages', urls: downloadable });
        vidInfo = ` · ${downloadable.length} 段视频已下载到「下载/jike-to-x/」，请手动拖入 X`;
      }
      if (blobOnly > 0) {
        vidInfo += ` · ${blobOnly} 段视频是 blob URL 无法下载`;
      }
    }

    showToast(`✅ 已填好${imgInfo}${vidInfo}，请检查后发送`, 6000, 'success');
  }

  // 启动
  if (document.readyState === 'complete') {
    setTimeout(run, 500);
  } else {
    window.addEventListener('load', () => setTimeout(run, 500));
  }
})();
