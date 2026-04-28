# 内容分发器 (Content Distributor)

> 把即刻上的帖子一键发到 X (Twitter)。

## 项目历程

### Phase 1: API 后端方案（已归档）
- **日期**：2026-04-27
- **思路**：搭建 Node.js 后端，通过 X API + 微博浏览器自动化实现「即刻 → X + 微博」的内容分发
- **搭建内容**：Express API 服务 + Web UI + SQLite 存储 + RSSHub 即刻拉取 + twitter-api-v2 发帖 + Playwright 微博自动化
- **放弃原因**：X Developer API 的配置流程过于复杂（需要申请开发者账号 → 创建 App → 配置 OAuth 权限 → 生成 4 组 Token），用户操作成本太高
- **文件位置**：所有代码已移至 `_archived_api方案/` 文件夹保留

### Phase 2: Chrome 浏览器插件（当前方案 ✅）
- **日期**：2026-04-27
- **思路**：做最简单的事——在即刻网页上注入「发到 X」按钮，点击后自动复制内容 + 打开 X 发帖页
- **优势**：零配置、不需要任何 API Key、安装即用
- **局限**：仅支持文字内容复制，图片需手动在 X 端上传；仅支持即刻 → X 方向

---

## 当前方案：Chrome 浏览器插件

### 安装方法

1. 打开 Chrome 浏览器，地址栏输入 `chrome://extensions/`
2. 右上角打开「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择本项目的 `chrome-extension/` 文件夹
5. 完成！

### 使用方法

1. 打开即刻网页 https://web.okjike.com
2. 浏览任意用户主页或动态流
3. 鼠标悬停到帖子上，会看到蓝色的「发到 X」按钮
4. 点击按钮 → 内容自动复制到剪贴板 + 打开 X 发帖页面
5. X 页面中短内容已自动填好，长内容可直接 Ctrl/Cmd+V 粘贴完整版

### 长文本处理

- X 推文限制 280 字符
- 即刻帖子超过 180 字时：**完整内容复制到剪贴板**，X intent URL 只填截断版
- 用户在 X 发帖页面中可以 Ctrl/Cmd+V 粘贴剪贴板中的完整内容，再手动编辑

---

## 文件结构

```
内容分发器/
├── aireadme.md              ← 本文件
├── chrome-extension/        ← 当前方案：Chrome 浏览器插件
│   ├── manifest.json        ← Chrome 扩展配置 (Manifest V3)
│   ├── content.js           ← 核心逻辑（注入按钮、提取内容、打开 X）
│   ├── styles.css           ← 按钮和通知的样式
│   ├── icon48.png           ← 扩展图标（48×48）
│   └── icon128.png          ← 扩展图标（128×128）
└── _archived_api方案/        ← 已归档：API 后端方案
    ├── src/                  ← TypeScript 源码
    ├── public/               ← Web UI
    ├── package.json
    ├── tsconfig.json
    └── ...
```

## 技术说明

- **Manifest V3**：最新的 Chrome 扩展标准
- **Content Script**：注入到即刻网页（web.okjike.com / m.okjike.com）
- **CSS Modules 适配**：即刻使用带哈希的动态类名（如 `_post_160sp_5`），插件通过 CSS 属性选择器 `[class*="_post_"]` 匹配
- **SPA 适配**：通过 MutationObserver 监听 DOM 变化 + 滚动事件监听，支持无限滚动加载和路由切换
- **X Intent API**：使用 `https://x.com/intent/tweet?text=...` 打开发帖页面，无需 API Key
- **安全截断**：长文本在 intent URL 中截断（防溢出），完整内容走剪贴板

## 已知限制 & 后续方向

- 即刻网页 DOM 结构随版本更新可能变化，届时需要更新选择器
- 暂不支持图片同步（需手动在 X 端上传）
- 暂只支持即刻 → X 单向
- 后续可考虑增加：批量选择同步、微博支持、图片自动下载并提示

---

*创建日期：2026-04-27 | 当前方案：Chrome Extension (Manifest V3)*
