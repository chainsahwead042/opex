const { getDB } = require('../db/database');
const { generateReply, classifyAndRoute } = require('./ai');
const { deductCredit } = require('../middleware/usage');
const { v4: uuidv4 } = require('uuid');

const PLATFORMS = {
  whatsapp: require('./platforms/whatsapp'),
  telegram: require('./platforms/telegram'),
  instagram: require('./platforms/instagram'),
  gmail: require('./platforms/gmail'),
  discord: require('./platforms/discord')
};

let pollingInterval = null;

function startPolling(io) {
  if (pollingInterval) return;

  pollingInterval = setInterval(async () => {
    await pollAllUsers(io);
  }, 60 * 1000); // Every 60 seconds

  // Also run immediately
  setTimeout(() => pollAllUsers(io), 5000);
}

function stopPolling() {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
}

async function pollAllUsers(io) {
  const db = getDB();
  const sessions = db.prepare(`
    SELECT ps.*, u.tier, u.credits_used, u.credits_limit
    FROM platform_sessions ps
    JOIN users u ON ps.user_id = u.id
    WHERE ps.status = 'connected'
  `).all();

  for (const session of sessions) {
    try {
      await pollUserPlatform(session, io);
    } catch (err) {
      console.error(`[POLL] Error polling ${session.platform} for user ${session.user_id}:`, err.message);
    }
  }
}

async function pollUserPlatform(session, io) {
  const { user_id: userId, platform, credits_used, credits_limit } = session;

  // Skip if user is out of credits
  if (credits_used >= credits_limit) return;

  const connector = PLATFORMS[platform];
  if (!connector) return;

  const messages = await connector.readMessages(userId);
  if (!messages || messages.length === 0) return;

  const db = getDB();
  const useOpus = session.tier === 'pro';

  for (const msg of messages) {
    // Skip if we've already processed this message (dedup by content+sender)
    const existing = db.prepare(`
      SELECT id FROM messages
      WHERE user_id = ? AND platform = ? AND sender = ? AND content = ?
      AND created_at > datetime('now', '-1 hour')
    `).get(userId, platform, msg.sender, msg.content);

    if (existing) continue;

    // Save incoming message
    const msgId = uuidv4();
    db.prepare(`
      INSERT INTO messages (id, user_id, platform, sender, content, direction, processed)
      VALUES (?, ?, ?, ?, ?, 'incoming', 0)
    `).run(msgId, userId, platform, msg.sender, msg.content);

    // Notify frontend of new message
    io.to(`user:${userId}`).emit('new_message', {
      id: msgId,
      platform,
      sender: msg.sender,
      content: msg.content,
      timestamp: new Date().toISOString()
    });

    // Generate AI reply
    try {
      const { reply, model, tokens } = await generateReply(msg.content, '', useOpus);

      // Save AI response to message
      db.prepare('UPDATE messages SET processed = 1, ai_response = ? WHERE id = ?').run(reply, msgId);

      // Deduct credit
      deductCredit(userId, msgId, model, tokens);
      db.prepare('UPDATE users SET credits_used = credits_used + 1 WHERE id = ?').run(userId);

      // Notify frontend of AI reply
      io.to(`user:${userId}`).emit('ai_reply', {
        messageId: msgId,
        platform,
        sender: msg.sender,
        reply,
        model,
        auto_sent: false // User must approve sending
      });

    } catch (err) {
      console.error(`[POLL] AI reply failed for msg ${msgId}:`, err.message);
    }
  }

  // Update last polled
  db.prepare('UPDATE platform_sessions SET last_polled = datetime(\'now\') WHERE user_id = ? AND platform = ?')
    .run(userId, platform);
}

module.exports = { startPolling, stopPolling, pollUserPlatform };
