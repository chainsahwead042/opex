const { launchBrowser, saveStorageState, screenshot } = require('../services/browser');

const URL = 'https://discord.com/app';

async function connect(userId) {
  const { page } = await launchBrowser(userId, 'discord', true);
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2500);
  const img = await screenshot(userId, 'discord');
  return img;
}

async function checkStatus(userId) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'discord');
  if (!session) return 'disconnected';

  try {
    const { page } = session;

    const serverList = await page.$('[aria-label="Servers"]');
    if (serverList) {
      await saveStorageState(userId, 'discord');
      return 'connected';
    }

    const loginBtn = await page.$('button[type="submit"]');
    if (loginBtn) return 'waiting_login';

    return 'loading';
  } catch {
    return 'error';
  }
}

async function readMessages(userId) {
  const browserService = require('../services/browser');
  let session = browserService.getSession(userId, 'discord');
  let ownedBrowser = null;
  const messages = [];

  if (!session) {
    const loaded = await browserService.loadStoredSession(userId, 'discord');
    session = loaded;
    ownedBrowser = loaded.browser;
  }

  const { page } = session;

  try {
    if (!page.url().includes('discord.com')) {
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    }

    await page.waitForSelector('[class*="container"] [class*="privateChannels"]', { timeout: 15000 }).catch(() => {});

    // Check DMs with unread badges
    const dmItems = await page.$$('[data-list-item-id*="private-channels"] [class*="channel"]');

    for (const item of dmItems.slice(0, 10)) {
      const badge = await item.$('[class*="numberBadge"]');
      if (!badge) continue;

      await item.click();
      await page.waitForTimeout(1000);

      const headerEl = await page.$('h3[class*="title"]');
      const sender = headerEl ? await headerEl.innerText() : 'Unknown';

      const msgEls = await page.$$('[class*="messageContent"]');
      for (const el of msgEls.slice(-3)) {
        const text = await el.innerText().catch(() => '');
        if (text.trim()) {
          messages.push({ sender: sender.trim(), content: text.trim(), platform: 'discord' });
        }
      }
    }
  } finally {
    if (ownedBrowser) await ownedBrowser.close();
  }

  return messages;
}

async function sendReply(userId, channelName, replyText) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'discord');
  if (!session) throw new Error('Discord not connected');

  const { page } = session;

  const dmItems = await page.$$('[data-list-item-id*="private-channels"] [class*="channel"]');
  for (const item of dmItems) {
    const name = await item.innerText().catch(() => '');
    if (name.toLowerCase().includes(channelName.toLowerCase())) {
      await item.click();
      await page.waitForTimeout(1000);

      const input = await page.$('[data-slate-editor="true"]');
      if (input) {
        await input.fill(replyText);
        await page.keyboard.press('Enter');
        return true;
      }
      break;
    }
  }

  return false;
}

module.exports = { connect, checkStatus, readMessages, sendReply };
