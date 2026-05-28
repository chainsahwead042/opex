const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../db/database');
const authMiddleware = require('../middleware/auth');
const browserService = require('../services/browser');

const PLATFORMS = {
  whatsapp:  require('../services/platforms/whatsapp'),
  telegram:  require('../services/platforms/telegram'),
  instagram: require('../services/platforms/instagram'),
  gmail:     require('../services/platforms/gmail'),
  discord:   require('../services/platforms/discord')
};

const router = express.Router();
router.use(authMiddleware);

// GET /api/platforms — list all platform statuses for user
router.get('/', (req, res) => {
  const db = getDB();
  const sessions = db.prepare(`
    SELECT platform, status, display_name, connected_at, last_polled
    FROM platform_sessions WHERE user_id = ?
  `).all(req.user.id);

  // Return all 5 platforms, filling defaults for unconnected ones
  const all = ['whatsapp', 'telegram', 'instagram', 'gmail', 'discord'].map(p => {
    const s = sessions.find(x => x.platform === p);
    return s || { platform: p, status: 'disconnected', display_name: null, connected_at: null };
  });

  res.json({ platforms: all });
});

// POST /api/platforms/:platform/connect — start connection flow
router.post('/:platform/connect', async (req, res) => {
  const { platform } = req.params;
  if (!PLATFORMS[platform]) return res.status(404).json({ error: 'Unknown platform' });

  const userId = req.user.id;
  const db = getDB();

  try {
    // Set status to 'connecting'
    const existing = db.prepare('SELECT id FROM platform_sessions WHERE user_id = ? AND platform = ?').get(userId, platform);
    if (existing) {
      db.prepare('UPDATE platform_sessions SET status = ? WHERE user_id = ? AND platform = ?').run('connecting', userId, platform);
    } else {
      db.prepare(`
        INSERT INTO platform_sessions (id, user_id, platform, status)
        VALUES (?, ?, ?, 'connecting')
      `).run(uuidv4(), userId, platform);
    }

    // Launch browser and get initial screenshot
    const screenshot = await PLATFORMS[platform].connect(userId);

    res.json({ status: 'connecting', screenshot });
  } catch (err) {
    console.error(`[PLATFORM] Connect ${platform} failed:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/platforms/:platform/status — poll connection status
router.get('/:platform/status', async (req, res) => {
  const { platform } = req.params;
  if (!PLATFORMS[platform]) return res.status(404).json({ error: 'Unknown platform' });

  const userId = req.user.id;
  const db = getDB();

  try {
    const status = await PLATFORMS[platform].checkStatus(userId);

    if (status === 'connected') {
      db.prepare(`
        UPDATE platform_sessions SET status = 'connected', connected_at = datetime('now')
        WHERE user_id = ? AND platform = ?
      `).run(userId, platform);
    }

    // Take a fresh screenshot if still connecting
    let screenshot = null;
    if (status !== 'connected' && status !== 'disconnected') {
      try {
        screenshot = await browserService.screenshot(userId, platform);
      } catch {}
    }

    res.json({ status, screenshot });
  } catch (err) {
    res.json({ status: 'error', error: err.message });
  }
});

// POST /api/platforms/:platform/disconnect
router.post('/:platform/disconnect', (req, res) => {
  const { platform } = req.params;
  const userId = req.user.id;
  const db = getDB();

  browserService.deleteStoredSession(userId, platform);
  db.prepare('UPDATE platform_sessions SET status = \'disconnected\', connected_at = NULL WHERE user_id = ? AND platform = ?')
    .run(userId, platform);

  res.json({ success: true });
});

// GET /api/platforms/:platform/messages — get stored messages
router.get('/:platform/messages', (req, res) => {
  const { platform } = req.params;
  const { limit = 50 } = req.query;
  const db = getDB();

  const messages = db.prepare(`
    SELECT * FROM messages
    WHERE user_id = ? AND platform = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(req.user.id, platform, parseInt(limit));

  res.json({ messages });
});

// POST /api/platforms/:platform/send — manually send a reply
router.post('/:platform/send', async (req, res) => {
  const { platform } = req.params;
  const { to, text, subject } = req.body;

  if (!PLATFORMS[platform]) return res.status(404).json({ error: 'Unknown platform' });
  if (!to || !text) return res.status(400).json({ error: 'to and text are required' });

  try {
    let result;
    if (platform === 'gmail') {
      result = await PLATFORMS[platform].sendReply(req.user.id, to, subject || 'Reply', text);
    } else {
      result = await PLATFORMS[platform].sendReply(req.user.id, to, text);
    }

    // Log the outgoing message
    const db = getDB();
    db.prepare(`
      INSERT INTO messages (id, user_id, platform, sender, content, direction)
      VALUES (?, ?, ?, 'me', ?, 'outgoing')
    `).run(uuidv4(), req.user.id, platform, text);

    res.json({ success: result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/platforms/messages/all — all messages across all platforms
router.get('/messages/all', (req, res) => {
  const { limit = 100 } = req.query;
  const db = getDB();

  const messages = db.prepare(`
    SELECT * FROM messages
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(req.user.id, parseInt(limit));

  res.json({ messages });
});

module.exports = router;
