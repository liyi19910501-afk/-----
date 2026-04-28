import express from 'express';
import path from 'path';
import { fetchJikePosts } from './platforms/jike.js';
import { postToX, isXConfigured } from './platforms/x.js';
import { postToWeibo, isWeiboConfigured, weiboLogin } from './platforms/weibo.js';
import {
  initDatabase,
  upsertPosts,
  getAllPosts,
  getUnsyncedPosts,
  markSynced,
  logSync,
  getSyncLogs,
} from './db/store.js';
import type { SyncResult } from './types.js';

const app = express();

app.use(express.json());
app.use(express.static(path.join(process.cwd(), 'public')));

/**
 * GET /api/status
 * 服务健康检查 + 各平台配置状态
 */
app.get('/api/status', (_req, res) => {
  res.json({
    status: 'ok',
    platforms: {
      x: { configured: isXConfigured() },
      weibo: { configured: isWeiboConfigured() },
      jike: {
        configured: !!(process.env.JIKE_USER_ID && process.env.RSSHUB_BASE_URL),
        userId: process.env.JIKE_USER_ID || '',
      },
    },
  });
});

/**
 * GET /api/posts
 * 获取所有帖子（含同步状态）
 */
app.get('/api/posts', (_req, res) => {
  try {
    const posts = getAllPosts();
    res.json({ success: true, posts });
  } catch (error) {
    res.status(500).json({ success: false, error: String(error) });
  }
});

/**
 * POST /api/fetch
 * 手动触发从即刻拉取最新动态
 */
app.post('/api/fetch', async (_req, res) => {
  try {
    const rsshubUrl = process.env.RSSHUB_BASE_URL || 'https://rsshub.app';
    const jikeUserId = process.env.JIKE_USER_ID;

    if (!jikeUserId) {
      return res.status(400).json({ success: false, error: '未配置即刻用户 ID (JIKE_USER_ID)' });
    }

    const posts = await fetchJikePosts(rsshubUrl, jikeUserId);
    upsertPosts(posts);

    const allPosts = getAllPosts();
    res.json({ success: true, fetched: posts.length, posts: allPosts });
  } catch (error) {
    res.status(500).json({ success: false, error: String(error) });
  }
});

/**
 * POST /api/sync/:postId
 * 同步指定帖子到 X 和/或微博
 */
app.post('/api/sync/:postId', async (req, res) => {
  const { postId } = req.params;
  const { platforms } = req.body as { platforms?: string[] };

  // 默认同步到所有平台
  const targetPlatforms = platforms || ['x', 'weibo'];

  try {
    const allPosts = getAllPosts();
    const post = allPosts.find(p => p.id === postId);

    if (!post) {
      return res.status(404).json({ success: false, error: '帖子不存在' });
    }

    const results: SyncResult[] = [];

    // 同步到 X
    if (targetPlatforms.includes('x') && !post.syncedToX) {
      if (!isXConfigured()) {
        results.push({ platform: 'x', success: false, error: 'X API 未配置' });
      } else {
        const xResult = await postToX(post.text, post.images);
        results.push(xResult);

        logSync(postId, 'x', xResult.success, xResult.error, xResult.postId);
        if (xResult.success && xResult.postId) {
          markSynced(postId, 'x', xResult.postId);
        }
      }
    }

    // 同步到微博
    if (targetPlatforms.includes('weibo') && !post.syncedToWeibo) {
      if (!isWeiboConfigured()) {
        results.push({ platform: 'weibo', success: false, error: '微博未登录，请先运行登录流程' });
      } else {
        const weiboResult = await postToWeibo(post.text, post.images);
        results.push(weiboResult);

        logSync(postId, 'weibo', weiboResult.success, weiboResult.error, weiboResult.postId);
        if (weiboResult.success && weiboResult.postId) {
          markSynced(postId, 'weibo', weiboResult.postId);
        }
      }
    }

    const updatedPosts = getAllPosts();
    res.json({ success: true, results, posts: updatedPosts });
  } catch (error) {
    res.status(500).json({ success: false, error: String(error) });
  }
});

/**
 * POST /api/sync-all
 * 一键同步所有未同步的帖子
 */
app.post('/api/sync-all', async (_req, res) => {
  try {
    const unsyncedPosts = getUnsyncedPosts();

    if (unsyncedPosts.length === 0) {
      return res.json({ success: true, message: '没有需要同步的帖子', results: [] });
    }

    const allResults: { postId: string; results: SyncResult[] }[] = [];

    for (const post of unsyncedPosts) {
      const results: SyncResult[] = [];

      if (!post.syncedToX && isXConfigured()) {
        const xResult = await postToX(post.text, post.images);
        results.push(xResult);
        logSync(post.id, 'x', xResult.success, xResult.error, xResult.postId);
        if (xResult.success && xResult.postId) {
          markSynced(post.id, 'x', xResult.postId);
        }
      }

      if (!post.syncedToWeibo && isWeiboConfigured()) {
        const weiboResult = await postToWeibo(post.text, post.images);
        results.push(weiboResult);
        logSync(post.id, 'weibo', weiboResult.success, weiboResult.error, weiboResult.postId);
        if (weiboResult.success && weiboResult.postId) {
          markSynced(post.id, 'weibo', weiboResult.postId);
        }
      }

      allResults.push({ postId: post.id, results });

      // 间隔 2 秒，避免触发风控
      await new Promise(resolve => setTimeout(resolve, 2000));
    }

    const updatedPosts = getAllPosts();
    res.json({ success: true, synced: allResults.length, allResults, posts: updatedPosts });
  } catch (error) {
    res.status(500).json({ success: false, error: String(error) });
  }
});

/**
 * POST /api/weibo/login
 * 触发微博登录流程
 */
app.post('/api/weibo/login', async (_req, res) => {
  try {
    await weiboLogin();
    res.json({ success: true, message: '微博登录流程已启动，请在弹出的浏览器中完成登录' });
  } catch (error) {
    res.status(500).json({ success: false, error: String(error) });
  }
});

/**
 * GET /api/logs
 * 获取同步日志
 */
app.get('/api/logs', (req, res) => {
  const limit = parseInt(req.query.limit as string) || 50;
  const logs = getSyncLogs(limit);
  res.json({ success: true, logs });
});

/**
 * POST /api/compose
 * 手动撰写内容并发送（模式 B 兼容）
 */
app.post('/api/compose', async (req, res) => {
  const { text, platforms } = req.body as { text: string; platforms?: string[] };

  if (!text || !text.trim()) {
    return res.status(400).json({ success: false, error: '内容不能为空' });
  }

  const targetPlatforms = platforms || ['x', 'weibo'];
  const results: SyncResult[] = [];

  if (targetPlatforms.includes('x')) {
    if (!isXConfigured()) {
      results.push({ platform: 'x', success: false, error: 'X API 未配置' });
    } else {
      const xResult = await postToX(text.trim());
      results.push(xResult);
    }
  }

  if (targetPlatforms.includes('weibo')) {
    if (!isWeiboConfigured()) {
      results.push({ platform: 'weibo', success: false, error: '微博未登录' });
    } else {
      const weiboResult = await postToWeibo(text.trim());
      results.push(weiboResult);
    }
  }

  res.json({ success: true, results });
});

export { app };
