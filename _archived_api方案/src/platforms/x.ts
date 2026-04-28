import { TwitterApi } from 'twitter-api-v2';
import type { SyncResult } from '../types.js';
import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';

let client: TwitterApi | null = null;

/**
 * 初始化 X (Twitter) API 客户端
 */
export function initXClient(
  apiKey: string,
  apiSecret: string,
  accessToken: string,
  accessTokenSecret: string
): void {
  client = new TwitterApi({
    appKey: apiKey,
    appSecret: apiSecret,
    accessToken,
    accessSecret: accessTokenSecret,
  });
  console.log('[X] API 客户端已初始化');
}

/**
 * 检查 X API 是否已配置
 */
export function isXConfigured(): boolean {
  return client !== null;
}

/**
 * 下载图片到临时文件
 */
async function downloadImage(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(destPath);
    const protocol = url.startsWith('https') ? https : http;

    protocol.get(url, (response) => {
      // 处理重定向
      if (response.statusCode === 301 || response.statusCode === 302) {
        const redirectUrl = response.headers.location;
        if (redirectUrl) {
          downloadImage(redirectUrl, destPath).then(resolve).catch(reject);
          return;
        }
      }

      response.pipe(file);
      file.on('finish', () => {
        file.close();
        resolve();
      });
    }).on('error', (err) => {
      fs.unlink(destPath, () => {}); // 清理失败的文件
      reject(err);
    });
  });
}

/**
 * 发推文到 X
 *
 * @param text 推文文字内容
 * @param imageUrls 图片 URL 列表（可选，最多 4 张）
 */
export async function postToX(text: string, imageUrls: string[] = []): Promise<SyncResult> {
  if (!client) {
    return { platform: 'x', success: false, error: 'X API 未初始化，请检查 .env 配置' };
  }

  try {
    // X 推文字数限制：280 字符（中文一个字算一个字符）
    let tweetText = text;
    if (tweetText.length > 280) {
      tweetText = tweetText.slice(0, 277) + '...';
      console.log('[X] 内容已截断至 280 字符');
    }

    // 上传图片（如果有）
    const mediaIds: string[] = [];
    if (imageUrls.length > 0) {
      // 确保临时目录存在
      const tmpDir = path.join(process.cwd(), 'data', 'tmp');
      fs.mkdirSync(tmpDir, { recursive: true });

      // X 最多支持 4 张图片
      const imagesToUpload = imageUrls.slice(0, 4);

      for (let i = 0; i < imagesToUpload.length; i++) {
        const imgUrl = imagesToUpload[i];
        const ext = path.extname(new URL(imgUrl).pathname) || '.jpg';
        const tmpFile = path.join(tmpDir, `upload_${Date.now()}_${i}${ext}`);

        try {
          console.log(`[X] 下载图片 ${i + 1}/${imagesToUpload.length}: ${imgUrl.slice(0, 80)}...`);
          await downloadImage(imgUrl, tmpFile);

          console.log(`[X] 上传图片 ${i + 1}/${imagesToUpload.length}...`);
          const mediaId = await client.v1.uploadMedia(tmpFile);
          mediaIds.push(mediaId);

          // 清理临时文件
          fs.unlinkSync(tmpFile);
        } catch (imgErr) {
          console.error(`[X] 图片 ${i + 1} 处理失败:`, imgErr);
          // 单张图片失败不影响整体发帖
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        }
      }
    }

    // 发帖
    const tweetPayload: any = { text: tweetText };
    if (mediaIds.length > 0) {
      tweetPayload.media = { media_ids: mediaIds };
    }

    const result = await client.v2.tweet(tweetPayload);
    console.log(`[X] 发帖成功，推文 ID: ${result.data.id}`);

    return {
      platform: 'x',
      success: true,
      postId: result.data.id,
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error('[X] 发帖失败:', errMsg);
    return { platform: 'x', success: false, error: errMsg };
  }
}
