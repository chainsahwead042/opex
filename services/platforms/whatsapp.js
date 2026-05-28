const { launchBrowser, saveStorageState, screenshot } = require('../services/browser');

const URL = 'https://web.whatsapp.com';

/**
 * Start the connection flow. Returns the QR code screenshot as base64.
 * The frontend polls /api/platforms/whatsapp/status until status === 'connected'.
 */
async function connect(userId) {
  const { page } = await launchBrowser(userId, 'whatsapp', true);
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });

  // Wait for QR code to appear
  await page.waitForSelector('canvas[aria-label="Scan this QR code to link a device"]', { timeout: 30000 })
    .catch(() => {});

  const img = await screenshot(userId, 'whatsapp');
  return img;
}

/**
 * Check if the user is authenticated (QR scanned).
 * Returns: 'connected' | 'waiting_qr' | 'error'
 */
async function checkStatus(userId) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'whatsapp');
  if (!session) return 'disconnected';

  try {
    const { page } = session;

    // WhatsApp shows the main chat list when logged in
    const chatList = await page.$('[data-testid="chat-list"]');
    if (chatList) {
      await saveStorageState(userId, 'whatsapp');
      return 'connected';
    }

    const qr = await page.$('canvas[aria-label="Scan this QR code to link a device"]');
    if (qr) return 'waiting_qr';

    return 'loading';
  } catch (err) {
    return 'error';
  }
}

/**
 * Read unread messages from WhatsApp Web.
 * Returns array of { sender, content, timestamp }
 */
async function readMessages(userId) {
  const browserService = require('../services/browser');
  let session = browserService.getSession(userId, 'whatsapp');
  let ownedBrowser = null;

  if (!session) {
    // Load stored session
    const loaded = await browserService.loadStoredSession(userId, 'whatsapp');
    session = loaded;
    ownedBrowser = loaded.browser;
  }

  const { page } = session;
  const messages = [];

  try {
    if (page.url() !== URL) {
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    }

    // Wait for chat list
    await page.waitForSelector('[data-testid="chat-list"]', { timeout: 15000 });

    // Find chats with unread messages
    const unreadChats = await page.$$('[data-testid="chat-list"] [data-testid="cell-frame-container"]');

    for (const chat of unreadChats.slice(0, 10)) {
      const unreadBadge = await chat.$('[data-testid="icon-unread-count"]');
      if (!unreadBadge) continue;

      await chat.click();
      await page.waitForTimeout(1000);

      // Get the sender name
      const senderEl = await page.$('[data-testid="conversation-header"] span[title]');
      const sender = senderEl ? await senderEl.getAttribute('title') : 'Unknown';

      // Get last few messages
      const msgEls = await page.$$('[data-testid="msg-container"] .copyable-text');
      for (const el of msgEls.slice(-3)) {
        const text = await el.innerText().catch(() => '');
        const ts = await el.getAttribute('data-pre-plain-text') || '';
        if (text.trim()) {
          messages.push({ sender, content: text.trim(), timestamp: ts, platform: 'whatsapp' });
        }
      }
    }
  } finally {
    if (ownedBrowser) await ownedBrowser.close();
  }

  return messages;
}

/**
 * Send a reply to a specific contact on WhatsApp Web.
 */
async function sendReply(userId, contactName, replyText) {
  const browserService = require('../services/browser');
  const session = browserService.getSession(userId, 'whatsapp');
  if (!session) throw new Error('WhatsApp not connected');

  const { page } = session;

  // Search for the contact
  const searchBtn = await page.$('[data-testid="search-container"]');
  if (searchBtn) await searchBtn.click();

  const searchInput = await page.waitForSelector('[data-testid="search-input"]', { timeout: 5000 });
  await searchInput.fill(contactName);
  await page.waitForTimeout(1500);

  const result = await page.$(`[title="${contactName}"]`);
  if (result) {
    await result.click();
    await page.waitForTimeout(1000);

    const inputBox = await page.waitForSelector('[data-testid="compose-box"] [contenteditable="true"]', { timeout: 5000 });
    await inputBox.fill(replyText);
    await page.keyboard.press('Enter');
    return true;
  }

  return false;
}

module.exports = { connect, checkStatus, readMessages, sendReply };
