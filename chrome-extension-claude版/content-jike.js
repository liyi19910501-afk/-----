/**
 * 即刻 → X 分发器 (Claude 版) — 即刻端采集脚本
 *
 * 在每条帖子上注入「发到 X」按钮：
 *  1. 提取正文 + 图片 + 原帖链接（强排除 + 去重）
 *  2. 弹预览模态，让用户检查/编辑/确认
 *  3. 确认后暂存到 background.session storage
 *  4. 打开 X compose 页 → X 端 content script 自动填充
 */

(function () {
  'use strict';
  if (window.__jtxJikeInjected) return;
  window.__jtxJikeInjected = true;

  console.log('[即刻→X Claude] 即刻端已加载');

  // ===== 配置（从 popup 同步）=====
  let config = {
    autoFillOnX: true,
    appendSourceLink: true,
    customSuffix: '',
    imageMode: 'auto',
    showPreview: true,
  };

  chrome.storage.sync.get(['settings'], (res) => {
    if (res && res.settings) config = { ...config, ...res.settings };
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.settings && changes.settings.newValue) {
      config = { ...config, ...changes.settings.newValue };
    }
  });

  // ===== Toast =====
  function showToast(msg, duration = 3500) {
    let toast = document.querySelector('.jtx-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'jtx-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), duration);
  }

  // ===== 文本去重 =====
  function dedupeText(text) {
    if (!text) return '';

    // 1. 整体折半检测（处理"文字重复两遍"的情况）
    const trimmed = text.trim();
    if (trimmed.length >= 20 && trimmed.length % 2 === 0) {
      const half = trimmed.length / 2;
      if (trimmed.slice(0, half) === trimmed.slice(half)) {
        return trimmed.slice(0, half);
      }
    }
    // 1b. 不限制偶数：用滑窗找重复
    const len = trimmed.length;
    for (let cut = 20; cut <= Math.floor(len / 2); cut++) {
      const head = trimmed.slice(0, cut);
      if (trimmed.slice(cut, cut * 2) === head) {
        // 整段重复，取一段
        return head;
      }
    }

    // 2. 行级去重
    const seen = new Set();
    return trimmed
      .split('\n')
      .filter((line) => {
        const key = line.trim();
        if (!key) return true; // 保留空行
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .join('\n');
  }

  // ===== 文本提取（强排除）=====
  function extractText(card) {
    // 1. 加法：找最具体的内容容器
    const candidates = card.querySelectorAll(
      '[class*="_content_"], [class*="_text_"], [class*="_body_"], [class*="_message_"]'
    );
    let bestEl = null;
    let bestLen = 0;
    for (const el of candidates) {
      // 跳过 header / action / footer / meta / topic / time
      if (el.closest(
        '[class*="_header_"], [class*="_action_"], [class*="_footer_"], ' +
        '[class*="_meta_"], [class*="_topic_"], [class*="_circle_"], ' +
        '[class*="_time_"], [class*="_user_"], [class*="_avatar_"]'
      )) continue;
      const len = (el.innerText || '').trim().length;
      if (len > bestLen) { bestLen = len; bestEl = el; }
    }

    let text = '';
    if (bestEl && bestLen >= 5) {
      const clone = bestEl.cloneNode(true);
      // 移除内嵌的非正文元素
      const innerStrip = [
        'button', '.jtx-btn', 'svg',
        '[class*="_header_"]', '[class*="_user_"]', '[class*="_nickname_"]', '[class*="_name_"]',
        '[class*="_avatar_"]', '[class*="avatar"]',
        '[class*="_time_"]', '[class*="_date_"]', '[class*="_meta_"]',
        '[class*="_action_"]', '[class*="_interact_"]', '[class*="_toolbar_"]',
        '[class*="_topic_"]', '[class*="_circle_"]', '[class*="_tag_"]', '[class*="_label_"]',
        '[class*="_count_"]', '[class*="_stat_"]',
        'a[href*="/topic/"]',
      ];
      for (const sel of innerStrip) {
        try { clone.querySelectorAll(sel).forEach((n) => n.remove()); } catch {}
      }
      // 移除内嵌的孤立数字（计数器/浏览量/ID）
      clone.querySelectorAll('span, div, em, i, b').forEach((n) => {
        if (n.children.length > 0) return; // 只处理叶子节点
        const t = (n.innerText || n.textContent || '').trim();
        if (/^\d{1,6}$/.test(t)) n.remove();
      });
      text = (clone.innerText || '').trim();
    } else {
      text = fallbackExtract(card);
    }

    // 行级清洗
    text = text
      .split('\n')
      .map((l) => l.trim())
      .filter((line) => {
        if (!line || line.length <= 1) return false;
        if (/^\d+$/.test(line)) return false; // 纯数字
        if (/^\d+\s*(秒|分钟|小时|天|周|月|年)前$/.test(line)) return false;
        if (/^(刚刚|昨天|前天|今天)$/.test(line)) return false;
        if (/^(发到\s*X|已复制|更多|查看更多)/.test(line)) return false;
        if (/^(赞|转|评|分享|收藏|回复)\s*\d*$/.test(line)) return false;
        return true;
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    // 末尾保险：去除"句号/感叹号/问号 + 孤立数字"残留
    text = text.replace(/([。！？.!?])\s*\d{1,6}\s*$/g, '$1');
    // 末尾纯数字（无标点收尾）也清掉
    text = text.replace(/\n\s*\d{1,6}\s*$/g, '').trim();

    // 关键：去重
    text = dedupeText(text);

    return text;
  }

  function fallbackExtract(card) {
    const clone = card.cloneNode(true);
    const removeSel = [
      '.jtx-btn', 'button', 'svg', 'img', 'video', 'audio',
      '[class*="avatar"], [class*="Avatar"]',
      '[class*="_header_"], [class*="_user_"], [class*="_nickname_"], [class*="_name_"]',
      '[class*="_action_"], [class*="_interact_"], [class*="_toolbar_"]',
      '[class*="_topic_"], [class*="_circle_"], [class*="_tag_"], [class*="_label_"]',
      '[class*="_image_"], [class*="_media_"], [class*="_picture_"], [class*="_video_"]',
      '[class*="_count_"], [class*="_stat_"]',
      'a[href*="/topic/"]',
      'time, [class*="_time_"], [class*="_date_"], [class*="_meta_"]',
    ];
    for (const sel of removeSel) {
      try { clone.querySelectorAll(sel).forEach((n) => n.remove()); } catch {}
    }
    return (clone.innerText || '').trim();
  }

  // ===== 图片提取 =====
  function extractImages(card) {
    const images = [];
    const imgs = card.querySelectorAll('img');
    for (const img of imgs) {
      const src = img.src || img.dataset.src || '';
      if (!src || src.startsWith('data:')) continue;

      const cls = (img.className || '') + ' ' + (img.parentElement?.className || '');
      if (/avatar|Avatar|emoji/i.test(cls)) continue;

      const w = img.naturalWidth || img.offsetWidth || 0;
      const h = img.naturalHeight || img.offsetHeight || 0;
      if (w > 0 && w < 80 && h > 0 && h < 80) continue;

      // 关键：保留 ?query 参数（即刻 CDN 需要签名/格式参数，否则图片 404）
      let full = src;
      if (img.dataset.original) full = img.dataset.original;

      if (!images.includes(full)) images.push(full);
    }
    return images;
  }

  // ===== 原帖链接 =====
  function extractSourceLink(card) {
    const link = card.querySelector('a[href*="/originalPost/"]');
    if (!link) return '';
    const href = link.getAttribute('href');
    return href.startsWith('http') ? href : `https://web.okjike.com${href}`;
  }

  // ===== 视频提取（包括 live 动图）=====
  function extractVideos(card) {
    const videos = [];
    const vids = card.querySelectorAll('video');
    for (const v of vids) {
      let url = v.src || v.currentSrc || '';
      if (!url) {
        const source = v.querySelector('source');
        if (source) url = source.src || '';
      }
      const poster = v.poster || '';

      // blob: URL 跨标签页传不了，但保留 poster 作为缩略图
      const isBlob = url.startsWith('blob:');
      if (!url && !poster) continue;
      if (!videos.find((x) => x.url === url && x.poster === poster)) {
        videos.push({
          url: isBlob ? '' : url,
          poster,
          isBlob,
        });
      }
    }
    return videos;
  }

  // ===== 外链提取（外链卡片、嵌入推文等）=====
  function extractExternalLinks(card) {
    const links = [];
    // 1. 普通 <a href>
    const anchors = card.querySelectorAll('a[href]');
    for (const a of anchors) {
      if (a.closest('.jtx-btn')) continue;
      const href = a.href;
      if (!href || href.startsWith('javascript:') || href.startsWith('#')) continue;
      try {
        const u = new URL(href);
        // 跳过即刻导航（用户主页/topic/originalPost 等），但保留文章链接
        const isArticle = /\/article/i.test(u.pathname);
        const isOriginalPost = /\/originalPost\//i.test(u.pathname); // 已由 sourceLink 处理
        const isJikeInternal = /okjike\.com|jike\.ru|jellow\.club|ruguoapp\.com/.test(u.hostname);
        if (isOriginalPost) continue;
        if (isJikeInternal && !isArticle) continue;
        if (u.hostname === location.hostname && !isArticle) continue;
        if (!links.includes(href)) links.push(href);
      } catch {}
    }
    // 2. iframe src（X embed、YouTube 等）
    const iframes = card.querySelectorAll('iframe[src]');
    for (const f of iframes) {
      const src = f.src;
      if (!src) continue;
      try {
        const u = new URL(src);
        if (/okjike\.com|jike\.ru/.test(u.hostname)) continue;
        if (!links.includes(src)) links.push(src);
      } catch {}
    }
    return links;
  }

  // ===== 预览模态 =====
  function showPreviewModal({ text, images, videos, externalLinks, sourceLink }) {
    return new Promise((resolve) => {
      // 移除已有
      document.querySelector('.jtx-modal-backdrop')?.remove();

      const backdrop = document.createElement('div');
      backdrop.className = 'jtx-modal-backdrop';
      backdrop.innerHTML = `
        <div class="jtx-modal" role="dialog" aria-label="预览发到 X">
          <div class="jtx-modal-header">
            <h3>预览：将发送到 X</h3>
            <button class="jtx-modal-close" aria-label="关闭">×</button>
          </div>
          <div class="jtx-modal-body">
            <div class="jtx-field">
              <label>正文（可编辑）</label>
              <textarea class="jtx-modal-text" rows="6"></textarea>
              <div class="jtx-field-meta">
                <span class="jtx-char-count">0 字</span>
                <span class="jtx-char-hint">X 限制 280 字符</span>
              </div>
            </div>
            <div class="jtx-field jtx-field-images">
              <label>图片（点击移除）<span class="jtx-img-count"></span></label>
              <div class="jtx-thumbs"></div>
            </div>
            <div class="jtx-field jtx-field-videos" style="display:none;">
              <label>视频 / Live 图<span class="jtx-vid-count"></span></label>
              <div class="jtx-vids"></div>
              <p class="jtx-vid-note">视频会下载到本地「下载/jike-to-x/」，请手动拖入 X</p>
            </div>
            <div class="jtx-field jtx-field-links" style="display:none;">
              <label>检测到的外链<span class="jtx-link-count"></span></label>
              <div class="jtx-links"></div>
            </div>
            <div class="jtx-field jtx-toggles">
              <label class="jtx-toggle">
                <input type="checkbox" class="jtx-toggle-source"> 追加原帖链接
              </label>
              <label class="jtx-toggle">
                <input type="checkbox" class="jtx-toggle-suffix"> 追加自定义后缀
              </label>
            </div>
          </div>
          <div class="jtx-modal-footer">
            <button class="jtx-btn-cancel">取消</button>
            <button class="jtx-btn-confirm">发到 X →</button>
          </div>
        </div>
      `;

      const textarea = backdrop.querySelector('.jtx-modal-text');
      const counter = backdrop.querySelector('.jtx-char-count');
      const charHint = backdrop.querySelector('.jtx-char-hint');
      const sourceToggle = backdrop.querySelector('.jtx-toggle-source');
      const suffixToggle = backdrop.querySelector('.jtx-toggle-suffix');

      // 正文（不含 suffix，suffix 通过 toggle 拼接）
      let baseText = text;

      // 默认勾选状态
      sourceToggle.checked = !!(config.appendSourceLink && sourceLink);
      sourceToggle.disabled = !sourceLink;
      if (!sourceLink) {
        sourceToggle.parentElement.style.opacity = '0.4';
        sourceToggle.parentElement.title = '该帖未识别到原帖链接';
      }
      suffixToggle.checked = !!(config.customSuffix);
      suffixToggle.disabled = !config.customSuffix;
      if (!config.customSuffix) {
        suffixToggle.parentElement.style.opacity = '0.4';
        suffixToggle.parentElement.title = '在扩展 popup 中可设置后缀';
      }

      const renderText = () => {
        let t = textarea.value;
        // 不动用户编辑过的正文 — 仅在初次渲染时拼装
        return t;
      };

      // 外链勾选状态
      const linkChecks = new Map(); // url -> checked
      (externalLinks || []).forEach((url) => linkChecks.set(url, true));

      const composeFinalText = () => {
        let t = textarea.value.trim();
        // 已勾选的外链拼到正文末（去重）
        const linksToAppend = [];
        for (const [url, checked] of linkChecks) {
          if (checked && !t.includes(url)) linksToAppend.push(url);
        }
        if (linksToAppend.length > 0) {
          t += (t ? '\n\n' : '') + linksToAppend.join('\n');
        }
        if (sourceToggle.checked && sourceLink) t += `\n\n来自即刻：${sourceLink}`;
        if (suffixToggle.checked && config.customSuffix) t += `\n\n${config.customSuffix}`;
        return t;
      };

      const updateCount = () => {
        const len = composeFinalText().length;
        counter.textContent = `${len} 字`;
        if (len > 280) {
          counter.classList.add('over');
          charHint.textContent = `已超 ${len - 280} 字（X 端会自动截断或标红）`;
        } else {
          counter.classList.remove('over');
          charHint.textContent = `X 限制 280 字符`;
        }
      };

      textarea.value = baseText;
      updateCount();
      textarea.addEventListener('input', updateCount);
      sourceToggle.addEventListener('change', updateCount);
      suffixToggle.addEventListener('change', updateCount);

      // 图片缩略图
      const thumbs = backdrop.querySelector('.jtx-thumbs');
      const imgCount = backdrop.querySelector('.jtx-img-count');
      const removed = new Set();

      const refreshImgCount = () => {
        const kept = images.length - removed.size;
        imgCount.textContent = images.length ? `（${kept}/${images.length}）` : '';
      };

      if (images.length === 0) {
        thumbs.innerHTML = '<span class="jtx-no-images">无图片</span>';
      } else {
        images.forEach((url, i) => {
          const t = document.createElement('div');
          t.className = 'jtx-thumb';
          t.innerHTML = `<img src="${url}" loading="lazy" referrerpolicy="no-referrer"><span class="jtx-thumb-x">×</span>`;
          // 加载失败时显示占位符
          const imgEl = t.querySelector('img');
          imgEl.addEventListener('error', () => {
            imgEl.style.display = 'none';
            const ph = document.createElement('div');
            ph.className = 'jtx-img-broken';
            ph.textContent = '🖼️';
            ph.title = '预览加载失败，但 X 端通过后台 fetch 仍可能成功';
            t.insertBefore(ph, imgEl);
          });
          t.addEventListener('click', () => {
            if (removed.has(i)) {
              removed.delete(i);
              t.classList.remove('removed');
            } else {
              removed.add(i);
              t.classList.add('removed');
            }
            refreshImgCount();
          });
          thumbs.appendChild(t);
        });
      }
      refreshImgCount();

      // ===== 视频缩略图 =====
      const videosArr = videos || [];
      const videoField = backdrop.querySelector('.jtx-field-videos');
      const vidsContainer = backdrop.querySelector('.jtx-vids');
      const vidCount = backdrop.querySelector('.jtx-vid-count');
      const removedVideos = new Set();
      const refreshVidCount = () => {
        const kept = videosArr.length - removedVideos.size;
        vidCount.textContent = videosArr.length ? `（${kept}/${videosArr.length}）` : '';
      };
      if (videosArr.length > 0) {
        videoField.style.display = 'block';
        videosArr.forEach((v, i) => {
          const t = document.createElement('div');
          t.className = 'jtx-thumb jtx-thumb-video';
          const posterImg = v.poster ? `<img src="${v.poster}" loading="lazy" onerror="this.style.opacity=0.3">` : '<div class="jtx-vid-placeholder">视频</div>';
          t.innerHTML = `${posterImg}<span class="jtx-play">▶</span><span class="jtx-thumb-x">×</span>`;
          if (!v.url && v.isBlob) {
            t.classList.add('jtx-thumb-warn');
            t.title = '此视频是 blob URL，无法直接下载，请在 X 端用录屏或手动上传';
          }
          t.addEventListener('click', () => {
            if (removedVideos.has(i)) {
              removedVideos.delete(i);
              t.classList.remove('removed');
            } else {
              removedVideos.add(i);
              t.classList.add('removed');
            }
            refreshVidCount();
          });
          vidsContainer.appendChild(t);
        });
        refreshVidCount();
      }

      // ===== 外链 =====
      const linksField = backdrop.querySelector('.jtx-field-links');
      const linksContainer = backdrop.querySelector('.jtx-links');
      const linkCountEl = backdrop.querySelector('.jtx-link-count');
      const refreshLinkCount = () => {
        const kept = [...linkChecks.values()].filter(Boolean).length;
        linkCountEl.textContent = (externalLinks || []).length ? `（${kept}/${(externalLinks || []).length}）` : '';
      };
      if ((externalLinks || []).length > 0) {
        linksField.style.display = 'block';
        externalLinks.forEach((url) => {
          const row = document.createElement('label');
          row.className = 'jtx-link-row';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = true;
          cb.addEventListener('change', () => {
            linkChecks.set(url, cb.checked);
            refreshLinkCount();
            updateCount();
          });
          const label = document.createElement('span');
          label.textContent = url;
          label.className = 'jtx-link-url';
          row.appendChild(cb);
          row.appendChild(label);
          linksContainer.appendChild(row);
        });
        refreshLinkCount();
      }

      // 关闭/取消
      const close = (result) => {
        backdrop.remove();
        document.removeEventListener('keydown', escHandler);
        resolve(result);
      };
      const escHandler = (e) => {
        if (e.key === 'Escape') close(null);
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          confirm();
        }
      };
      document.addEventListener('keydown', escHandler);

      backdrop.querySelector('.jtx-modal-close').addEventListener('click', () => close(null));
      backdrop.querySelector('.jtx-btn-cancel').addEventListener('click', () => close(null));
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(null); });

      const confirm = () => {
        const finalText = composeFinalText();
        const finalImages = images.filter((_, i) => !removed.has(i));
        const finalVideos = (videos || []).filter((_, i) => !removedVideos.has(i));
        if (!finalText && finalImages.length === 0 && finalVideos.length === 0) {
          showToast('❌ 内容为空');
          return;
        }
        close({ text: finalText, images: finalImages, videos: finalVideos });
      };
      backdrop.querySelector('.jtx-btn-confirm').addEventListener('click', confirm);

      document.body.appendChild(backdrop);
      setTimeout(() => textarea.focus(), 100);
    });
  }

  // ===== 创建按钮 =====
  function createButton(card) {
    const btn = document.createElement('button');
    btn.className = 'jtx-btn';
    btn.title = '发到 X (Twitter)';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
      <span>发到 X</span>
    `;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleClick(card, btn);
    });
    return btn;
  }

  async function handleClick(card, btn) {
    const text = extractText(card);
    const images = extractImages(card);
    const videos = extractVideos(card);
    const externalLinks = extractExternalLinks(card);
    const sourceLink = extractSourceLink(card);

    console.log('[即刻→X] 抽取结果:', {
      textLength: text.length,
      imageCount: images.length,
      videoCount: videos.length,
      externalLinks,
      sourceLink,
    });

    if (!text && images.length === 0 && videos.length === 0) {
      showToast('❌ 未能提取到内容');
      return;
    }

    let finalText, finalImages, finalVideos;

    if (config.showPreview) {
      const result = await showPreviewModal({ text, images, videos, externalLinks, sourceLink });
      if (!result) {
        showToast('已取消');
        return;
      }
      finalText = result.text;
      finalImages = result.images;
      finalVideos = result.videos;
    } else {
      // 直发：按 popup 配置拼接
      finalText = text;
      const newLinks = (externalLinks || []).filter((l) => !finalText.includes(l));
      if (newLinks.length > 0) finalText += '\n\n' + newLinks.join('\n');
      if (config.appendSourceLink && sourceLink) finalText += `\n\n来自即刻：${sourceLink}`;
      if (config.customSuffix) finalText += `\n\n${config.customSuffix}`;
      finalImages = images;
      finalVideos = videos;
    }

    await sendToX(finalText, finalImages, finalVideos, btn);
  }

  async function sendToX(text, images, videos, btn) {
    const payload = {
      text,
      images,
      videos: videos || [],
      timestamp: Date.now(),
      autoFill: config.autoFillOnX,
      imageMode: config.imageMode,
    };

    try {
      await chrome.runtime.sendMessage({ type: 'stagePayload', payload });
    } catch (err) {
      console.error('[即刻→X] 暂存失败:', err);
    }

    // 兜底：复制完整文本到剪贴板
    try { await navigator.clipboard.writeText(text); } catch {}

    // 视觉反馈
    btn.classList.add('done');
    btn.querySelector('span').textContent = '已发送 ✓';
    setTimeout(() => {
      btn.classList.remove('done');
      btn.querySelector('span').textContent = '发到 X';
    }, 2500);

    const imgInfo = images.length ? `（${images.length} 张图）` : '';
    showToast(`✅ 已暂存${imgInfo}，正在打开 X...`);

    const xUrl = config.autoFillOnX
      ? 'https://x.com/compose/post'
      : `https://x.com/intent/tweet?text=${encodeURIComponent(text.slice(0, 280))}`;

    try {
      await chrome.runtime.sendMessage({ type: 'openX', url: xUrl });
    } catch (err) {
      window.open(xUrl, '_blank');
    }
  }

  // ===== 注入按钮 =====
  function injectIntoCards(cards) {
    let count = 0;
    for (const card of cards) {
      if (card.dataset.jtxDone === '1') continue;
      if (card.querySelector('.jtx-btn')) continue;
      if ((card.innerText || '').length < 15) continue;

      // 嵌套 _post_ 防御：如果父级也是 _post_ 卡片且已注入过，跳过这个内嵌的
      let p = card.parentElement;
      let skip = false;
      while (p && p !== document.body) {
        if (p.dataset && p.dataset.jtxDone === '1') { skip = true; break; }
        p = p.parentElement;
      }
      if (skip) continue;

      card.dataset.jtxDone = '1';
      card.classList.add('jtx-card');

      const btn = createButton(card);
      const actionsArea =
        card.querySelector('[class*="_action_"]') ||
        card.querySelector('[class*="_interact_"]') ||
        card.querySelector('[class*="_toolbar_"]');

      if (actionsArea) {
        actionsArea.appendChild(btn);
      } else {
        card.style.position = 'relative';
        card.appendChild(btn);
      }
      count++;
    }
    if (count > 0) console.log(`[即刻→X] 注入 ${count} 个按钮`);
  }

  function fullScan() {
    injectIntoCards(document.querySelectorAll('[class*="_post_"]'));
  }

  setTimeout(fullScan, 1500);

  let pending = null;
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (!pending) pending = new Set();
        if (node.matches && node.matches('[class*="_post_"]')) pending.add(node);
        if (node.querySelectorAll) {
          node.querySelectorAll('[class*="_post_"]').forEach((c) => pending.add(c));
        }
      }
    }
    if (!pending || pending.size === 0) return;

    clearTimeout(observer._t);
    observer._t = setTimeout(() => {
      const cards = pending;
      pending = null;
      injectIntoCards(cards);
    }, 400);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      setTimeout(fullScan, 1000);
    }
  }, 1000);
})();
