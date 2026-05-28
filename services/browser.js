const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { getDB } = require('../db/database');

const SESSIONS_DIR = path.join(__dirname, '..', 'sessions');
if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });

// Active browser instances: { userId_platform: { browser, context, page } }
const activeSessions = {};

function sessionKey(userId, platform) {
  return `${userId}_${platform}`;
}

function storagePath(userId, platform) {
  return path.join(SESSIONS_DIR, `${userId}_${platform}.json`);
}

/**
 * Launch a browser for a user+platform. Returns { browser, context, page }.
 * If a storage state file exists, it is loaded (restores cookies/localStorage).
 */
async function launchBrowser(userId, platform, headless = true) {
  const key = sessionKey(userId, platform);

  // Close any existing session
  if (activeSessions[key]) {
    try { await activeSessions[key].browser.close(); } catch {}
    delete activeSessions[key];
  }

  const stPath = storagePath(userId, platform);
  const launchOptions = {
    headless,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  };

  const browser = await chromium.launch(launchOptions);
  const contextOptions = { viewport: { width: 1280, height: 900 } };

  if (fs.existsSync(stPath)) {
    contextOptions.storageState = stPath;
  }

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();

  activeSessions[key] = { browser, context, page };
  return activeSessions[key];
}

/**
 * Save the current browser storage state (cookies, localStorage) to disk.
 */
async function saveStorageState(userId, platform) {
  const key = sessionKey(userId, platform);
  const session = activeSessions[key];
  if (!session) throw new Error('No active session');

  const stPath = storagePath(userId, platform);
  await session.context.storageState({ path: stPath });
  return stPath;
}

/**
 * Take a screenshot and return as base64 PNG.
 */
async function screenshot(userId, platform) {
  const key = sessionKey(userId, platform);
  const session = activeSessions[key];
  if (!session) throw new Error('No active session');

  const buf = await session.page.screenshot({ type: 'png', fullPage: false });
  return `data:image/png;base64,${buf.toString('base64')}`;
}

/**
 * Check if a saved storage state exists for user+platform.
 */
function hasStoredSession(userId, platform) {
  return fs.existsSync(storagePath(userId, platform));
}

/**
 * Delete stored session.
 */
function deleteStoredSession(userId, platform) {
  const stPath = storagePath(userId, platform);
  if (fs.existsSync(stPath)) fs.unlinkSync(stPath);

  const key = sessionKey(userId, platform);
  if (activeSessions[key]) {
    try { activeSessions[key].browser.close(); } catch {}
    delete activeSessions[key];
  }
}

/**
 * Get the active session for a user+platform if one exists.
 */
function getSession(userId, platform) {
  return activeSessions[sessionKey(userId, platform)] || null;
}

/**
 * Load a stored session into a new browser (for polling).
 * Caller is responsible for closing the browser after use.
 */
async function loadStoredSession(userId, platform) {
  const stPath = storagePath(userId, platform);
  if (!fs.existsSync(stPath)) throw new Error('No stored session');

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const context = await browser.newContext({
    storageState: stPath,
    viewport: { width: 1280, height: 900 }
  });

  const page = await context.newPage();
  return { browser, context, page };
}

module.exports = {
  launchBrowser,
  saveStorageState,
  screenshot,
  hasStoredSession,
  deleteStoredSession,
  getSession,
  loadStoredSession,
  storagePath
};
