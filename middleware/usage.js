const { getDB } = require('../db/database');

/**
 * Check if the user has credits remaining.
 * Attaches req.canUseOpus (boolean) to the request.
 */
function usageMiddleware(req, res, next) {
  const user = req.user;
  if (!user) return res.status(401).json({ error: 'Unauthorised' });

  if (user.credits_used >= user.credits_limit) {
    return res.status(429).json({
      error: 'Monthly usage limit reached',
      credits_used: user.credits_used,
      credits_limit: user.credits_limit,
      tier: user.tier,
      upgrade_required: user.tier === 'free'
    });
  }

  // Only pro users can use Opus
  req.canUseOpus = user.tier === 'pro';
  next();
}

/**
 * Deduct credits from a user after a successful AI call.
 * tokensUsed is the total token count returned by Anthropic.
 * We count every API call as 1 credit (simplest for users to understand).
 */
function deductCredit(userId, taskId, model, tokensUsed) {
  const db = getDB();
  const { v4: uuidv4 } = require('uuid');

  // Increment user credits_used by 1
  db.prepare(`UPDATE users SET credits_used = credits_used + 1 WHERE id = ?`).run(userId);

  // Log detailed usage
  db.prepare(`
    INSERT INTO usage_logs (id, user_id, task_id, model, tokens)
    VALUES (?, ?, ?, ?, ?)
  `).run(uuidv4(), userId, taskId || null, model, tokensUsed || 0);
}

module.exports = { usageMiddleware, deductCredit };
