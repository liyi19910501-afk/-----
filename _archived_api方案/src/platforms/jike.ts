import Parser from 'rss-parser';
import type { Post } from '../types.js';

const parser = new Parser({
  customFields: {
    item: [['media:content', 'mediaContent', { keepArray: true }]],
  },
});

/**
 * 从 RSSHub 拉取即刻用户的最新动态
 */
export async function fetchJikePosts(
  rsshubBaseUrl: string,
  jikeUserId: string,
  limit: number = 20
): Promise<Post[]> {
  const feedUrl = `${rsshubBaseUrl.replace(/\/$/, '')}/jike/user/${jikeUserId}`;

  console.log(`[即刻] 正在拉取 RSS: ${feedUrl}`);

  try {
    const feed = await parser.parseURL(feedUrl);
    const posts: Post[] = [];

    for (const item of feed.items.slice(0, limit)) {
      // 提取图片 URL
      const images: string[] = [];

      // 方法 1: 从 media:content 提取
      if (item.mediaContent) {
        for (const media of item.mediaContent as any[]) {
          const url = media?.$?.url || media?.url;
          if (url && typeof url === 'string') {
            images.push(url);
          }
        }
      }

      // 方法 2: 从 content/description 中的 <img> 标签提取
      const content = item.content || item['content:encoded'] || item.description || '';
      const imgRegex = /<img[^>]+src="([^"]+)"/g;
      let match;
      while ((match = imgRegex.exec(content)) !== null) {
        if (!images.includes(match[1])) {
          images.push(match[1]);
        }
      }

      // 提取纯文字内容（去掉 HTML 标签）
      let text = (item.title || item.contentSnippet || content || '')
        .replace(/<[^>]*>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim();

      // 生成唯一 ID（RSSHub 通常会提供 guid）
      const id = item.guid || item.link || `jike-${Date.now()}-${Math.random()}`;

      posts.push({
        id,
        text,
        images,
        publishedAt: item.pubDate ? new Date(item.pubDate) : new Date(),
        link: item.link || '',
        source: 'jike',
      });
    }

    console.log(`[即刻] 成功拉取 ${posts.length} 条动态`);
    return posts;
  } catch (error) {
    console.error('[即刻] 拉取失败:', error);
    throw new Error(`即刻动态拉取失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}
