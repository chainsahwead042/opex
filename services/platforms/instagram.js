const { launchBrowser, saveStorageState, screenshot } = require('../services/browser');

const URL = 'https://www.instagram.com/direct/inbox/';

async function connect(userId) {
  const { page } = await launchBrowser(userId, 'instagram', true);
  await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2000);
  const img = await screenshot(userId, 'instagram');
  return img;
}

async function checkStatus(userId) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'instagram');
  if (!session) return 'disconnected';

  try {
    const { page } = session;

    // Instagram shows nav when logged in
    const nav = await page.$('nav[role="navigation"]');
    if (nav) {
      await saveStorageState(userId, 'instagram');
      return 'connected';
    }

    const loginForm = await page.$('input[name="username"]');
    if (loginForm) return 'waiting_login';

    return 'loading';
  } catch {
    return 'error';
  }
}

async function readMessages(userId) {
  const browserService = require('../services/browser');
  let session = browserService.getSession(userId, 'instagram');
  let ownedBrowser = null;
  const messages = [];

  if (!session) {
    const loaded = await browserService.loadStoredSession(userId, 'instagram');
    session = loaded;
    ownedBrowser = loaded.browser;
  }

  const { page } = session;

  try {
    if (!page.url().includes('instagram.com/direct')) {
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    }

    await page.waitForSelector('[role="listbox"], [role="list"]', { timeout: 15000 });

    // Get conversation threads
    const threads = await page.$$('[role="listitem"]');
    for (const thread of threads.slice(0, 10)) {
      // Check for unread indicator (bold text or dot)
      const unread = await thread.$('span[style*="font-weight: 700"], [data-visualcompletion="ignore-dynamic"]');
      if (!unread) continue;

      await thread.click();
      await page.waitForTimeout(1500);

      // Get sender name from header
      const header = await page.$('header[role="banner"] h2, [role="main"] header');
      const sender = header ? await header.innerText().catch(() => 'Unknown') : 'Unknown';

      // Get recent messages
      const msgEls = await page.$$('[role="row"] span');
      for (const el of msgEls.slice(-3)) {
        const text = await el.innerText().catch(() => '');
        if (text.trim() && text.length > 1) {
          messages.push({ sender: sender.trim(), content: text.trim(), platform: 'instagram' });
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
  const session = browserService.getSession(userId, 'instagram');
  if (!session) throw new Error('Instagram not connected');

  const { page } = session;

  if (!page.url().includes('direct/inbox')) {
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
  }

  // Find the thread
  const threads = await page.$$('[role="listitem"]');
  for (const thread of threads) {
    const name = await thread.innerText().catch(() => '');
    if (name.toLowerCase().includes(contactName.toLowerCase())) {
      await thread.click();
      await page.waitForTimeout(1500);

      const input = await page.$('textarea[placeholder*="Message"]');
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
