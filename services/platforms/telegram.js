const { launchBrowser, saveStorageState, screenshot } = require('../services/browser');

const URL = 'https://web.telegram.org/a/';

async function connect(userId) {
  const { page } = await launchBrowser(userId, 'telegram', true);
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);
  const img = await screenshot(userId, 'telegram');
  return img;
}

async function checkStatus(userId) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'telegram');
  if (!session) return 'disconnected';

  try {
    const { page } = session;
    // Telegram shows .LeftColumn when logged in
    const leftCol = await page.$('#LeftColumn');
    if (leftCol) {
      await saveStorageState(userId, 'telegram');
      return 'connected';
    }
    // Auth page shows phone input
    const phoneInput = await page.$('input[type="tel"]');
    if (phoneInput) return 'waiting_login';

    // QR auth option
    const qrLink = await page.$('[href="#/login/qr"]');
    if (qrLink) return 'waiting_qr';

    return 'loading';
  } catch {
    return 'error';
  }
}

async function readMessages(userId) {
  const browserService = require('../services/browser');
  let session = browserService.getSession(userId, 'telegram');
  let ownedBrowser = null;
  const messages = [];

  if (!session) {
    const loaded = await browserService.loadStoredSession(userId, 'telegram');
    session = loaded;
    ownedBrowser = loaded.browser;
  }

  const { page } = session;

  try {
    if (!page.url().includes('web.telegram.org')) {
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    }

    await page.waitForSelector('.ChatList', { timeout: 15000 });

    // Find chats with unread badges
    const chatItems = await page.$$('.ListItem.Chat');
    for (const item of chatItems.slice(0, 10)) {
      const badge = await item.$('.Badge.unread');
      if (!badge) continue;

      await item.click();
      await page.waitForTimeout(1000);

      const titleEl = await page.$('.MiddleHeader .peer-title');
      const sender = titleEl ? await titleEl.innerText() : 'Unknown';

      const msgEls = await page.$$('.Message .text-content');
      for (const el of msgEls.slice(-3)) {
        const text = await el.innerText().catch(() => '');
        if (text.trim()) {
          messages.push({ sender, content: text.trim(), platform: 'telegram' });
        }
      }
    }
  } finally {
    if (ownedBrowser) await ownedBrowser.close();
  }

  return messages;
}

async function sendReply(userId, contactName, replyText) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'telegram');
  if (!session) throw new Error('Telegram not connected');

  const { page } = session;

  // Use the search to find the contact
  const searchBtn = await page.$('[data-testid="search"]');
  if (searchBtn) await searchBtn.click();

  await page.fill('input[placeholder*="search" i]', contactName);
  await page.waitForTimeout(1500);

  const result = await page.$(`.ListItem .peer-title`);
  if (result) {
    const text = await result.innerText();
    if (text.toLowerCase().includes(contactName.toLowerCase())) {
      await result.click();
      await page.waitForTimeout(1000);

      const input = await page.$('.input-message-input');
      if (input) {
        await input.fill(replyText);
        await page.keyboard.press('Enter');
        return true;
      }
    }
  }

  return false;
}

module.exports = { connect, checkStatus, readMessages, sendReply };
