/**
 * 帖子数据结构 —— 各平台统一格式
 */
export interface Post {
  /** 帖子的唯一标识（来自源平台） */
  id: string;
  /** 文字内容 */
  text: string;
  /** 图片 URL 列表 */
  images: string[];
  /** 发布时间 */
  publishedAt: Date;
  /** 原帖链接 */
  link: string;
  /** 来源平台 */
  source: 'jike' | 'x' | 'weibo';
}

/**
 * 同步结果
 */
export interface SyncResult {
  platform: 'x' | 'weibo';
  success: boolean;
  postId?: string;
  error?: string;
}

/**
 * 帖子同步状态（UI 展示用）
 */
export interface PostWithSyncStatus extends Post {
  syncedToX: boolean;
  syncedToWeibo: boolean;
  xPostId?: string;
  weiboPostId?: string;
}
