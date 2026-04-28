/**
 * 即刻 → X 分发器 Background Service Worker
 * 负责下载帖子图片到用户本地
 */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'downloadImages') {
    const { urls } = message;
    let downloadCount = 0;

    for (const url of urls) {
      try {
        // 从 URL 中提取文件名
        const urlObj = new URL(url);
        const pathParts = urlObj.pathname.split('/');
        let filename = pathParts[pathParts.length - 1] || `jike_image_${Date.now()}`;

        // 确保有扩展名
        if (!filename.match(/\.(jpg|jpeg|png|gif|webp)$/i)) {
          filename += '.jpg';
        }

        chrome.downloads.download({
          url: url,
          filename: `jike-to-x/${filename}`,
          conflictAction: 'uniquify',
        }, (downloadId) => {
          if (downloadId) {
            downloadCount++;
            console.log(`[即刻→X] 下载图片: ${filename}`);
          }
        });
      } catch (err) {
        console.error('[即刻→X] 下载失败:', url, err);
      }
    }

    sendResponse({ success: true, count: urls.length });
  }
  return true; // 保持消息通道
});
