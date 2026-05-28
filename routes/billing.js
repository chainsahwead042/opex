const express = require('express');
const crypto = require('crypto');
const { getDB } = require('../db/database');
const authMiddleware = require('../middleware/auth');
const { getUserUsage, upgradeTier, downgradeTier, PRO_LIMIT } = require('../services/usage');

const router = express.Router();

// GET /api/billing/usage — current user usage stats
router.get('/usage', authMiddleware, (req, res) => {
  try {
    const usage = getUserUsage(req.user.id);
    res.json({ usage });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/billing/tiers — tier info
router.get('/tiers', (req, res) => {
  res.json({
    tiers: [
      {
        id: 'free',
        name: 'Free',
        price: 0,
        credits: parseInt(process.env.FREE_MONTHLY_LIMIT || '50'),
        model: 'Claude Sonnet 4.6',
        features: [
          '50 AI tasks per month',
          'All 5 platform connections',
          'Code generation',
          'Graphic design',
          'Video editing',
          'Claude Sonnet 4.6 model'
        ]
      },
      {
        id: 'pro',
        name: 'Pro',
        price: 70,
        credits: parseInt(process.env.PRO_MONTHLY_LIMIT || '1000'),
        model: 'Claude Opus 4.6 + Sonnet 4.6',
        features: [
          '1000 AI tasks per month',
          'All 5 platform connections',
          'Code generation',
          'Graphic design',
          'Video editing + AI generation',
          'Claude Opus 4.6 (most powerful)',
          'Priority processing',
          'Download all outputs'
        ]
      }
    ]
  });
});

// POST /api/billing/freemius/webhook
// Freemius sends webhooks when subscriptions are created/cancelled/renewed
router.post('/freemius/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const signature = req.headers['x-freemius-signature'];
  const secret = process.env.FREEMIUS_SECRET_KEY;

  if (secret && signature) {
    const computed = crypto
      .createHmac('sha256', secret)
      .update(req.body)
      .digest('hex');

    if (computed !== signature) {
      return res.status(403).json({ error: 'Invalid signature' });
    }
  }

  let event;
  try {
    event = JSON.parse(req.body.toString());
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  const db = getDB();
  const userEmail = event.user?.email;

  if (!userEmail) return res.status(200).json({ received: true });

  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(userEmail.toLowerCase());
  if (!user) return res.status(200).json({ received: true }); // User not registered yet

  const eventType = event.type || event.event;

  if (eventType === 'subscription.activated' || eventType === 'subscription.renewed') {
    const expiresAt = event.subscription?.next_payment_at || null;
    upgradeTier(user.id, expiresAt);
    console.log(`[BILLING] Upgraded user ${user.id} to pro`);
  }

  if (eventType === 'subscription.cancelled' || eventType === 'subscription.expired') {
    downgradeTier(user.id);
    console.log(`[BILLING] Downgraded user ${user.id} to free`);
  }

  res.status(200).json({ received: true });
});

// POST /api/billing/manual-upgrade — for testing / manual upgrades
// In production, only allow this via admin key
router.post('/manual-upgrade', authMiddleware, (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== process.env.ADMIN_KEY) {
    return res.status(403).json({ error: 'Admin key required' });
  }

  const { userId, expiresAt } = req.body;
  const targetId = userId || req.user.id;

  upgradeTier(targetId, expiresAt || null);
  res.json({ success: true, message: `User ${targetId} upgraded to pro` });
});

// POST /api/billing/manual-downgrade
router.post('/manual-downgrade', authMiddleware, (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== process.env.ADMIN_KEY) {
    return res.status(403).json({ error: 'Admin key required' });
  }

  const { userId } = req.body;
  const targetId = userId || req.user.id;

  downgradeTier(targetId);
  res.json({ success: true });
});

module.exports = router;
