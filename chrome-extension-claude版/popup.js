/**
 * 即刻 → X 分发器 (Claude 版) — Popup 配置
 */

const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  showPreview: true,
  autoFillOnX: true,
  appendSourceLink: true,
  customSuffix: '',
  imageMode: 'auto',
};

async function load() {
  const { settings = {} } = await chrome.storage.sync.get('settings');
  const cfg = { ...DEFAULTS, ...settings };
  $('showPreview').checked = cfg.showPreview;
  $('autoFillOnX').checked = cfg.autoFillOnX;
  $('appendSourceLink').checked = cfg.appendSourceLink;
  $('customSuffix').value = cfg.customSuffix;
  $('imageMode').value = cfg.imageMode;
}

async function save() {
  const settings = {
    showPreview: $('showPreview').checked,
    autoFillOnX: $('autoFillOnX').checked,
    appendSourceLink: $('appendSourceLink').checked,
    customSuffix: $('customSuffix').value.trim(),
    imageMode: $('imageMode').value,
  };
  await chrome.storage.sync.set({ settings });
  $('status').textContent = '✅ 已保存';
  setTimeout(() => { $('status').textContent = ''; }, 1500);
}

document.addEventListener('DOMContentLoaded', () => {
  load();
  $('saveBtn').addEventListener('click', save);
});
