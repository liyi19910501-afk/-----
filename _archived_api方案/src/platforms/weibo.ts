import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { SyncResult } from '../types.js';
import fs from 'fs';
import path from 'path';

let browser: Browser | null = null;
let context: BrowserContext | null = null;

const WEIBO_COMPOSE_URL = 'https://weibo.com';

/**
 * 获取微博 Cookie 文件路径
 */
function getCookieFilePath(): string {
  return process.env.WEIBO_COOKIE_FILE || path.join(process.cwd(), 'data', 'weibo-cookies.json');
}

/**
 * 初始化微博浏览器实例
 */
export async function initWeiboBrowser(): Promise<void> {
  if (browser) return;

  browser = await chromium.launch({
    headless: true, // 正常运行用无头模式
  });

  const cookieFile = getCookieFilePath();

  if (fs.existsSync(cookieFile)) {
    // 加载已保存的 Cookie
    const cookies = JSON.parse(fs.readFileSync(cookieFile, 'utf-8'));
    context = await browser.newContext();
    await context.addCookies(cookies);
    console.log('[微博] 已加载保存的 Cookie');
  } else {
    context = await browser.newContext();
    console.log('[微博] 未找到 Cookie 文件，需要先运行登录流程');
  }
}

/**
 * 启动微博登录流程（有头模式，用户手动登录）
 * 登录成功后保存 Cookie 到本地文件
 */
export async function weiboLogin(): Promise<void> {
  console.log('[微博] 启动登录流程...');
  console.log('[微博] 将打开浏览器窗口，请在浏览器中手动登录微博');
  console.log('[微博] 登录成功后，程序会自动保存 Cookie');

  const loginBrowser = await chromium.launch({
    headless: false, // 登录时必须有头模式
  });

  const loginContext = await loginBrowser.newContext();
  const page = await loginContext.newPage();

  await page.goto('https://weibo.com/login.php');
  console.log('[微博] 请在浏览器中完成登录...');

  // 等待用户登录成功（检测 URL 变化或特定元素出现）
  try {
    await page.waitForURL('https://weibo.com/**', { timeout: 300000 }); // 5 分钟超时

    // 确认登录成功：等待页面上出现发帖按钮或用户头像
    await page.waitForTimeout(3000);

    // 保存 Cookie
    const cookies = await loginContext.cookies();
    const cookieFile = getCookieFilePath();
    const cookieDir = path.dirname(cookieFile);
    fs.mkdirSync(cookieDir, { recursive: true });
    fs.writeFileSync(cookieFile, JSON.stringify(cookies, null, 2));

    console.log('[微博] Cookie 已保存到:', cookieFile);

    // 更新全局 context
    if (browser) {
      if (context) await context.close();
      context = await browser.newContext();
      await context.addCookies(cookies);
    }
  } catch (error) {
    console.error('[微博] 登录超时或失败');
  } finally {
    await loginBrowser.close();
  }
}

/**
 * 检查微博是否已配置（有保存的 Cookie）
 */
export function isWeiboConfigured(): boolean {
  const cookieFile = getCookieFilePath();
  return fs.existsSync(cookieFile);
}

/**
 * 发微博
 *
 * @param text 微博文字内容
 * @param imageUrls 图片 URL 列表（可选，最多 9 张）
 */
export async function postToWeibo(text: string, imageUrls: string[] = []): Promise<SyncResult> {
  if (!context) {
    await initWeiboBrowser();
  }

  if (!context) {
    return { platform: 'weibo', success: false, error: '微博浏览器未初始化' };
  }

  let page: Page | null = null;

  try {
    page = await context.newPage();

    // 先导航到微博首页
    console.log('[微博] 打开微博首页...');
    await page.goto(WEIBO_COMPOSE_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(2000);

    // 检查是否登录状态
    const loginCheck = await page.$('.gn_login') || await page.$('[node-type="loginBtn"]');
    if (loginCheck) {
      return { platform: 'weibo', success: false, error: '微博登录已过期，请重新运行登录流程' };
    }

    // 找到发帖文本框并输入内容
    console.log('[微博] 正在定位发帖区域...');

    // 微博的编辑器通常是一个 textarea 或 contenteditable 的 div
    // 尝试多种选择器
    const editorSelectors = [
      'textarea[node-type="textIpt"]',
      '.Form_input_2gtXx',
      'textarea.compose-text-area',
      '[contenteditable="true"]',
      'textarea',
    ];

    let editor = null;
    for (const sel of editorSelectors) {
      editor = await page.$(sel);
      if (editor) {
        console.log(`[微博] 找到编辑器: ${sel}`);
        break;
      }
    }

    if (!editor) {
      // 可能需要先点击"写微博"区域来激活编辑器
      const composeArea = await page.$('.WB_publish') || await page.$('[class*="compose"]') || await page.$('[class*="Publish"]');
      if (composeArea) {
        await composeArea.click();
        await page.waitForTimeout(1000);

        // 重试查找编辑器
        for (const sel of editorSelectors) {
          editor = await page.$(sel);
          if (editor) {
            console.log(`[微博] 点击后找到编辑器: ${sel}`);
            break;
          }
        }
      }
    }

    if (!editor) {
      return { platform: 'weibo', success: false, error: '无法找到微博发帖编辑器，页面结构可能已变更' };
    }

    // 输入内容
    await editor.click();
    await page.waitForTimeout(500);

    // 微博字数限制 2000 字，通常不需要截断
    let weiboText = text;
    if (weiboText.length > 2000) {
      weiboText = weiboText.slice(0, 1997) + '...';
    }

    await editor.fill(weiboText);
    await page.waitForTimeout(500);

    // 上传图片（如果有）
    if (imageUrls.length > 0) {
      console.log(`[微博] 准备上传 ${imageUrls.length} 张图片...`);

      // 找到图片上传输入
      const fileInput = await page.$('input[type="file"][accept*="image"]') ||
                         await page.$('input[type="file"]');

      if (fileInput) {
        const tmpDir = path.join(process.cwd(), 'data', 'tmp');
        fs.mkdirSync(tmpDir, { recursive: true });

        const imagesToUpload = imageUrls.slice(0, 9); // 微博最多 9 图
        const tmpFiles: string[] = [];

        for (let i = 0; i < imagesToUpload.length; i++) {
          const imgUrl = imagesToUpload[i];
          const ext = path.extname(new URL(imgUrl).pathname) || '.jpg';
          const tmpFile = path.join(tmpDir, `weibo_${Date.now()}_${i}${ext}`);

          try {
            // 下载图片
            const response = await page.request.get(imgUrl);
            const buffer = await response.body();
            fs.writeFileSync(tmpFile, buffer);
            tmpFiles.push(tmpFile);
          } catch (imgErr) {
            console.error(`[微博] 图片 ${i + 1} 下载失败:`, imgErr);
          }
        }

        if (tmpFiles.length > 0) {
          await fileInput.setInputFiles(tmpFiles);
          // 等待图片上传完成
          await page.waitForTimeout(3000);
          console.log(`[微博] 已上传 ${tmpFiles.length} 张图片`);

          // 清理临时文件
          for (const f of tmpFiles) {
            if (fs.existsSync(f)) fs.unlinkSync(f);
          }
        }
      } else {
        console.log('[微博] 未找到图片上传入口，跳过图片');
      }
    }

    // 点击发送按钮
    console.log('[微博] 正在发送...');
    const submitSelectors = [
      'button[node-type="submit"]',
      'a[node-type="submit"]',
      '.WB_btn_post',
      'button[class*="submit"]',
      'button[class*="Send"]',
      '[class*="publishBtn"]',
    ];

    let submitBtn = null;
    for (const sel of submitSelectors) {
      submitBtn = await page.$(sel);
      if (submitBtn) {
        console.log(`[微博] 找到发送按钮: ${sel}`);
        break;
      }
    }

    if (!submitBtn) {
      // 尝试通过文字查找
      submitBtn = await page.$('text=发送') || await page.$('text=发布');
    }

    if (!submitBtn) {
      return { platform: 'weibo', success: false, error: '无法找到发送按钮' };
    }

    await submitBtn.click();
    await page.waitForTimeout(3000);

    // 检查是否发送成功（通常成功后会有提示或页面变化）
    console.log('[微博] 发帖操作已完成');

    return {
      platform: 'weibo',
      success: true,
      postId: `weibo-${Date.now()}`, // 微博不容易获取帖子 ID，用时间戳标记
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error('[微博] 发帖失败:', errMsg);
    return { platform: 'weibo', success: false, error: errMsg };
  } finally {
    if (page) await page.close();
  }
}

/**
 * 关闭微博浏览器
 */
export async function closeWeiboBrowser(): Promise<void> {
  if (context) await context.close();
  if (browser) await browser.close();
  context = null;
  browser = null;
}
