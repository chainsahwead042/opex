const { getDB } = require('../db/database');

const FREE_LIMIT = parseInt(process.env.FREE_MONTHLY_LIMIT || '50');
const PRO_LIMIT  = parseInt(process.env.PRO_MONTHLY_LIMIT || '1000');

function getUserUsage(userId) {
  const db = getDB();
  const user = db.prepare('SELECT credits_used, credits_limit, tier FROM users WHERE id = ?').get(userId);
  if (!user) throw new Error('User not found');
  return {
    used:      user.credits_used,
    limit:     user.credits_limit,
    remaining: Math.max(0, user.credits_limit - user.credits_used),
    tier:      user.tier,
    percent:   Math.min(100, Math.round((user.credits_used / user.credits_limit) * 100))
  };
}

function resetMonthlyCredits() {
  const db = getDB();
  const result = db.prepare('UPDATE users SET credits_used = 0').run();
  return result.changes;
}

function upgradeTier(userId, expiresAt) {
  const db = getDB();
  db.prepare(`
    UPDATE users
    SET tier = 'pro', credits_limit = ?, tier_expires_at = ?
    WHERE id = ?
  `).run(PRO_LIMIT, expiresAt, userId);
}

function downgradeTier(userId) {
  const db = getDB();
  db.prepare(`
    UPDATE users
    SET tier = 'free', credits_limit = ?, tier_expires_at = NULL
    WHERE id = ?
  `).run(FREE_LIMIT, userId);
}

module.exports = { getUserUsage, resetMonthlyCredits, upgradeTier, downgradeTier, FREE_LIMIT, PRO_LIMIT };
