import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import type { Post, PostWithSyncStatus } from '../types.js';

let db: Database.Database;

/**
 * 初始化数据库
 */
export function initDatabase(): void {
  const dbDir = path.join(process.cwd(), 'data');
  fs.mkdirSync(dbDir, { recursive: true });

  const dbPath = path.join(dbDir, 'sync.db');
  db = new Database(dbPath);

  // 启用 WAL 模式提升并发性能
  db.pragma('journal_mode = WAL');

  // 创建表
  db.exec(`
    CREATE TABLE IF NOT EXISTS synced_posts (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      images TEXT DEFAULT '[]',
      published_at TEXT NOT NULL,
      link TEXT DEFAULT '',
      source TEXT DEFAULT 'jike',
      synced_to_x INTEGER DEFAULT 0,
      synced_to_weibo INTEGER DEFAULT 0,
      x_post_id TEXT,
      weibo_post_id TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      success INTEGER NOT NULL,
      error_message TEXT,
      result_post_id TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (post_id) REFERENCES synced_posts(id)
    );
  `);

  console.log('[数据库] 初始化完成:', dbPath);
}

/**
 * 保存或更新帖子
 */
export function upsertPost(post: Post): void {
  const stmt = db.prepare(`
    INSERT INTO synced_posts (id, text, images, published_at, link, source)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      text = excluded.text,
      images = excluded.images,
      updated_at = datetime('now')
  `);

  stmt.run(
    post.id,
    post.text,
    JSON.stringify(post.images),
    post.publishedAt.toISOString(),
    post.link,
    post.source
  );
}

/**
 * 批量保存帖子
 */
export function upsertPosts(posts: Post[]): void {
  const upsertMany = db.transaction((posts: Post[]) => {
    for (const post of posts) {
      upsertPost(post);
    }
  });
  upsertMany(posts);
}

/**
 * 标记帖子已同步到某平台
 */
export function markSynced(postId: string, platform: 'x' | 'weibo', resultPostId: string): void {
  if (platform === 'x') {
    db.prepare('UPDATE synced_posts SET synced_to_x = 1, x_post_id = ?, updated_at = datetime(\'now\') WHERE id = ?')
      .run(resultPostId, postId);
  } else {
    db.prepare('UPDATE synced_posts SET synced_to_weibo = 1, weibo_post_id = ?, updated_at = datetime(\'now\') WHERE id = ?')
      .run(resultPostId, postId);
  }
}

/**
 * 记录同步日志
 */
export function logSync(postId: string, platform: string, success: boolean, error?: string, resultPostId?: string): void {
  db.prepare(`
    INSERT INTO sync_log (post_id, platform, success, error_message, result_post_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(postId, platform, success ? 1 : 0, error || null, resultPostId || null);
}

/**
 * 获取所有帖子（带同步状态）
 */
export function getAllPosts(): PostWithSyncStatus[] {
  const rows = db.prepare(`
    SELECT * FROM synced_posts
    ORDER BY published_at DESC
  `).all() as any[];

  return rows.map(row => ({
    id: row.id,
    text: row.text,
    images: JSON.parse(row.images || '[]'),
    publishedAt: new Date(row.published_at),
    link: row.link,
    source: row.source,
    syncedToX: !!row.synced_to_x,
    syncedToWeibo: !!row.synced_to_weibo,
    xPostId: row.x_post_id,
    weiboPostId: row.weibo_post_id,
  }));
}

/**
 * 获取未同步的帖子
 */
export function getUnsyncedPosts(): PostWithSyncStatus[] {
  const rows = db.prepare(`
    SELECT * FROM synced_posts
    WHERE synced_to_x = 0 OR synced_to_weibo = 0
    ORDER BY published_at DESC
  `).all() as any[];

  return rows.map(row => ({
    id: row.id,
    text: row.text,
    images: JSON.parse(row.images || '[]'),
    publishedAt: new Date(row.published_at),
    link: row.link,
    source: row.source,
    syncedToX: !!row.synced_to_x,
    syncedToWeibo: !!row.synced_to_weibo,
    xPostId: row.x_post_id,
    weiboPostId: row.weibo_post_id,
  }));
}

/**
 * 检查帖子是否存在
 */
export function postExists(postId: string): boolean {
  const row = db.prepare('SELECT 1 FROM synced_posts WHERE id = ?').get(postId);
  return !!row;
}

/**
 * 获取同步日志
 */
export function getSyncLogs(limit: number = 50): any[] {
  return db.prepare(`
    SELECT * FROM sync_log
    ORDER BY created_at DESC
    LIMIT ?
  `).all(limit);
}
