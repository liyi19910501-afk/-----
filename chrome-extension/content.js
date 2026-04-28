/**
 * 即刻 → X 分发器 Content Script
 *
 * 在即刻网页的每条帖子上注入「→ X」按钮
 * 点击后：复制文字 + 下载图片 + 打开 X 发帖页面
 */

(function () {
  'use strict';

  if (window.__jikeToXInjected) return;
  window.__jikeToXInjected = true;

  console.log('[即刻→X] 插件已加载');

  const MAX_INTENT_TEXT_LENGTH = 180;

  // ===== 工具函数 =====

  function showToast(message, duration = 3500) {
    let toast = document.querySelector('.jike-to-x-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'jike-to-x-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), duration);
  }

  /**
   * 从帖子中提取纯文字正文（排除法）
   */
  function extractPostText(postElement) {
    const clone = postElement.cloneNode(true);

    // 移除所有非正文元素
    const removeSelectors = [
      // 我们自己的按钮
      '.jike-to-x-btn',
      // 头像
      '[class*="avatar"], [class*="Avatar"]',
      // 用户名 / header
      '[class*="_header_"], [class*="_name_"], [class*="_user_"], [class*="_nickname_"]',
      // 时间
      '[class*="_time_"], [class*="_date_"], [class*="_meta_"], time',
      // 操作栏（点赞/评论/分享）
      '[class*="_actions_"], [class*="_action_"], [class*="_interact_"], [class*="_toolbar_"]',
      '[class*="_like_"], [class*="_comment_"], [class*="_share_"], [class*="_repost_"]',
      // 话题 / 圈子标签
      '[class*="_topic_"], [class*="_tag_"], [class*="_label_"], [class*="_circle_"], [class*="_group_"]',
      // 话题链接（即刻的话题通常是链接到 /topic/ 或含有特定路径）
      'a[href*="/topic/"]',
      // 图片 / 视频 / 媒体
      'img, video, audio, [class*="_image_"], [class*="_media_"], [class*="_picture_"], [class*="_video_"]',
      // 图标
      'svg',
      // 所有按钮
      'button',
    ];

    for (const sel of removeSelectors) {
      try {
        clone.querySelectorAll(sel).forEach(el => el.remove());
      } catch { /* 忽略无效选择器 */ }
    }

    // 提取并清理文字
    let text = clone.innerText || '';
    const lines = text.split('\n')
      .map(l => l.trim())
      .filter(line => {
        if (!line || line.length <= 1) return false;
        if (/^\d+$/.test(line)) return false;                              // 纯数字
        if (/^\d+\s*(秒|分钟|小时|天|周|月|年)前$/.test(line)) return false; // 时间
        if (/^(刚刚|昨天|前天|今天)$/.test(line)) return false;
        if (/^(点赞|评论|分享|转发|收藏|回复|更多|发到\s*X|已复制)/.test(line)) return false;
        if (/^(赞|转|评)\s*\d*$/.test(line)) return false;
        return true;
      });

    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /**
   * 从帖子中提取图片 URL（排除头像等小图）
   */
  function extractPostImages(postElement) {
    const images = [];
    const imgEls = postElement.querySelectorAll('img');

    for (const img of imgEls) {
      const src = img.src || img.dataset.src || '';
      if (!src) continue;

      // 排除头像
      const cls = (img.className || '') + ' ' + (img.parentElement?.className || '');
      if (/avatar|Avatar/i.test(cls)) continue;

      // 排除表情、图标等小图
      // 检查渲染尺寸或 naturalSize
      const w = img.naturalWidth || img.width || img.offsetWidth || 0;
      const h = img.naturalHeight || img.height || img.offsetHeight || 0;
      if (w > 0 && w < 60 && h > 0 && h < 60) continue;

      // 排除 base64 小图标
      if (src.startsWith('data:') && src.length < 500) continue;

      // 尝试获取大图 URL（即刻图片 URL 通常可以去掉尾部参数获取原图）
      let fullSrc = src;
      // 如果有 data-original 或 data-src，优先用
      if (img.dataset.original) fullSrc = img.dataset.original;
      if (img.dataset.src && img.dataset.src.length > src.length) fullSrc = img.dataset.src;

      if (!images.includes(fullSrc)) {
        images.push(fullSrc);
      }
    }

    return images;
  }

  function truncateForIntent(text) {
    if (text.length <= MAX_INTENT_TEXT_LENGTH) return text;
    return text.slice(0, MAX_INTENT_TEXT_LENGTH - 3) + '...';
  }

  /**
   * 通过 background script 下载图片
   */
  function downloadImages(urls) {
    if (!urls || urls.length === 0) return;
    try {
      chrome.runtime.sendMessage(
        { type: 'downloadImages', urls },
        (response) => {
          if (chrome.runtime.lastError) {
            console.log('[即刻→X] 图片下载消息发送失败:', chrome.runtime.lastError);
          }
        }
      );
    } catch (err) {
      console.log('[即刻→X] 图片下载通道不可用:', err);
    }
  }

  /**
   * 创建「→ X」按钮
   */
  function createXButton(postElement) {
    const btn = document.createElement('button');
    btn.className = 'jike-to-x-btn';
    btn.title = '发到 X (Twitter)';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
      </svg>
      <span>发到 X</span>
    `;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const fullText = extractPostText(postElement);
      const images = extractPostImages(postElement);

      if (!fullText && images.length === 0) {
        showToast('❌ 未能提取到帖子内容');
        return;
      }

      // 1. 复制文字到剪贴板
      const clipboardText = fullText || '';
      navigator.clipboard.writeText(clipboardText).then(() => {
        // 2. 下载图片（如果有）
        if (images.length > 0) {
          downloadImages(images);
        }

        // 3. 打开 X 发帖页面
        const intentText = truncateForIntent(clipboardText);
        const tweetUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(intentText)}`;
        window.open(tweetUrl, '_blank', 'width=600,height=450');

        // 4. 反馈
        btn.classList.add('copied');
        btn.querySelector('span').textContent = '已复制 ✓';

        let toastMsg = '✅ 文字已复制';
        if (clipboardText.length > MAX_INTENT_TEXT_LENGTH) {
          toastMsg += '（长文请在 X 中 Ctrl+V）';
        }
        if (images.length > 0) {
          toastMsg += ` · ${images.length} 张图片已下载到「下载」文件夹，请在 X 中上传`;
        }
        showToast(toastMsg, 5000);

        setTimeout(() => {
          btn.classList.remove('copied');
          btn.querySelector('span').textContent = '发到 X';
        }, 3000);
      }).catch(() => {
        const intentText = truncateForIntent(fullText);
        const tweetUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(intentText)}`;
        window.open(tweetUrl, '_blank');
        showToast('📋 已打开 X 发帖页面');
      });
    });

    return btn;
  }

  /**
   * 查找帖子卡片并注入按钮
   */
  function injectButtons() {
    let injectedCount = 0;

    const postCards = document.querySelectorAll('[class*="_post_"]');

    for (const card of postCards) {
      if (card.dataset.jikeToX === 'done') continue;
      if (card.querySelector('.jike-to-x-btn')) continue;
      if ((card.innerText || '').length < 15) continue;

      card.dataset.jikeToX = 'done';
      card.classList.add('jike-to-x-card');

      const btn = createXButton(card);
      const actionsArea = card.querySelector('[class*="_actions_"]') ||
                          card.querySelector('[class*="_interact_"]') ||
                          card.querySelector('[class*="_toolbar_"]');

      if (actionsArea) {
        actionsArea.appendChild(btn);
      } else {
        card.style.position = 'relative';
        card.appendChild(btn);
      }
      injectedCount++;
    }

    // 兜底
    if (injectedCount === 0) {
      const postLinks = document.querySelectorAll('a[href*="/originalPost/"]');
      const processed = new Set();
      for (const link of postLinks) {
        let parent = link.parentElement;
        let depth = 0;
        while (parent && depth < 8) {
          if (parent.dataset.jikeToX === 'done' || processed.has(parent)) break;
          if ((parent.innerText || '').length > 20 && (parent.innerText || '').length < 3000) {
            if (parent.querySelectorAll('a[href*="/originalPost/"]').length <= 1) {
              processed.add(parent);
              parent.dataset.jikeToX = 'done';
              parent.classList.add('jike-to-x-card');
              parent.style.position = 'relative';
              parent.appendChild(createXButton(parent));
              injectedCount++;
              break;
            }
          }
          parent = parent.parentElement;
          depth++;
        }
      }
    }

    if (injectedCount > 0) console.log(`[即刻→X] 新增 ${injectedCount} 个按钮`);
    return injectedCount;
  }

  // ===== 初始化 =====
  setTimeout(() => injectButtons(), 2000);

  const observer = new MutationObserver(() => {
    clearTimeout(observer._debounce);
    observer._debounce = setTimeout(injectButtons, 600);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  let scrollTimer;
  window.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(injectButtons, 800);
  }, { passive: true });

})();
