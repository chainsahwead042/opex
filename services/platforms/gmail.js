const { launchBrowser, saveStorageState, screenshot } = require('../services/browser');

const URL = 'https://mail.google.com/mail/u/0/#inbox';

async function connect(userId) {
  const { page } = await launchBrowser(userId, 'gmail', true);
  await page.goto('https://accounts.google.com/signin', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2000);
  const img = await screenshot(userId, 'gmail');
  return img;
}

async function checkStatus(userId) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'gmail');
  if (!session) return 'disconnected';

  try {
    const { page } = session;

    const inbox = await page.$('[aria-label="Inbox"]');
    if (inbox) {
      await saveStorageState(userId, 'gmail');
      return 'connected';
    }

    const emailInput = await page.$('input[type="email"]');
    if (emailInput) return 'waiting_login';

    return 'loading';
  } catch {
    return 'error';
  }
}

async function readMessages(userId) {
  const browserService = require('../services/browser');
  let session = browserService.getSession(userId, 'gmail');
  let ownedBrowser = null;
  const messages = [];

  if (!session) {
    const loaded = await browserService.loadStoredSession(userId, 'gmail');
    session = loaded;
    ownedBrowser = loaded.browser;
  }

  const { page } = session;

  try {
    if (!page.url().includes('mail.google.com')) {
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    }

    await page.waitForSelector('[role="main"]', { timeout: 15000 });

    // Find unread emails (bold rows)
    const unreadRows = await page.$$('tr.zA.zE');
    for (const row of unreadRows.slice(0, 5)) {
      const senderEl = await row.$('.yX.xY span[email]');
      const subjectEl = await row.$('.y6 span');
      const previewEl = await row.$('.y2');

      const sender  = senderEl  ? await senderEl.getAttribute('name') || await senderEl.innerText() : 'Unknown';
      const subject = subjectEl ? await subjectEl.innerText() : '';
      const preview = previewEl ? await previewEl.innerText() : '';

      if (subject || preview) {
        messages.push({
          sender: sender.trim(),
          content: `Subject: ${subject}\n${preview}`.trim(),
          platform: 'gmail'
        });
      }
    }
  } finally {
    if (ownedBrowser) await ownedBrowser.close();
  }

  return messages;
}

async function sendReply(userId, to, subject, body) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'gmail');
  if (!session) throw new Error('Gmail not connected');

  const { page } = session;

  if (!page.url().includes('mail.google.com')) {
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
  }

  // Click compose
  const composeBtn = await page.$('[gh="cm"]');
  if (!composeBtn) throw new Error('Compose button not found');
  await composeBtn.click();
  await page.waitForTimeout(1500);

  // Fill To
  const toField = await page.waitForSelector('[name="to"]', { timeout: 5000 });
  await toField.fill(to);
  await page.keyboard.press('Tab');

  // Fill Subject
  const subjectField = await page.$('[name="subjectbox"]');
  if (subjectField) await subjectField.fill(subject);

  // Fill Body
  const bodyField = await page.$('[role="textbox"][aria-label*="Message Body"]');
  if (bodyField) await bodyField.fill(body);

  // Send
  const sendBtn = await page.$('[data-tooltip*="Send"]');
  if (sendBtn) {
    await sendBtn.click();
    return true;
  }

  return false;
}

module.exports = { connect, checkStatus, readMessages, sendReply };
