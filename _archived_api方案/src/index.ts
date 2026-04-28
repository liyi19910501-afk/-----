import dotenv from 'dotenv';
dotenv.config();

import { app } from './server.js';
import { initDatabase } from './db/store.js';
import { initXClient } from './platforms/x.js';
import { initWeiboBrowser } from './platforms/weibo.js';

const PORT = parseInt(process.env.PORT || '3000');

async function main() {
  console.log('');
  console.log('='.repeat(50));
  console.log('  📡 内容分发器 Content Distributor');
  console.log('='.repeat(50));
  console.log('');

  // 1. 初始化数据库
  initDatabase();

  // 2. 初始化 X API（如果已配置）
  const { X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET } = process.env;
  if (X_API_KEY && X_API_SECRET && X_ACCESS_TOKEN && X_ACCESS_TOKEN_SECRET) {
    initXClient(X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET);
  } else {
    console.log('[X] ⚠️  API 未配置，请在 .env 文件中填写 X API 凭据');
  }

  // 3. 初始化微博浏览器（如果有保存的 Cookie）
  try {
    await initWeiboBrowser();
  } catch (err) {
    console.log('[微博] ⚠️  浏览器初始化失败:', err);
  }

  // 4. 启动 Web 服务
  app.listen(PORT, () => {
    console.log('');
    console.log(`🚀 服务已启动: http://localhost:${PORT}`);
    console.log('');
    console.log('使用说明:');
    console.log('  1. 打开浏览器访问上面的地址');
    console.log('  2. 点击「拉取即刻动态」获取最新帖子');
    console.log('  3. 选择帖子点击「同步」发布到 X 和微博');
    console.log('');
  });
}

main().catch(console.error);
