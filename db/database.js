const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'nexus.db');
let db;

function getDB() {
  if (!db) throw new Error('Database not initialised. Call initDB() first.');
  return db;
}

async function initDB() {
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    -- Users
    CREATE TABLE IF NOT EXISTS users (
      id          TEXT PRIMARY KEY,
      email       TEXT UNIQUE NOT NULL,
      password    TEXT NOT NULL,
      name        TEXT NOT NULL,
      tier        TEXT NOT NULL DEFAULT 'free',
      credits_used    INTEGER NOT NULL DEFAULT 0,
      credits_limit   INTEGER NOT NULL DEFAULT 50,
      tier_expires_at TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Platform sessions (one row per user per platform)
    CREATE TABLE IF NOT EXISTS platform_sessions (
      id           TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL,
      platform     TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'disconnected',
      storage_path TEXT,
      display_name TEXT,
      connected_at TEXT,
      last_polled  TEXT,
      UNIQUE(user_id, platform),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Incoming messages captured from platforms
    CREATE TABLE IF NOT EXISTS messages (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL,
      platform    TEXT NOT NULL,
      sender      TEXT,
      content     TEXT,
      direction   TEXT NOT NULL DEFAULT 'incoming',
      processed   INTEGER NOT NULL DEFAULT 0,
      ai_response TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Task queue (code, video, design, reply requests)
    CREATE TABLE IF NOT EXISTS tasks (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL,
      type        TEXT NOT NULL,
      prompt      TEXT,
      context     TEXT,
      result      TEXT,
      result_path TEXT,
      status      TEXT NOT NULL DEFAULT 'pending',
      model_used  TEXT,
      tokens_used INTEGER NOT NULL DEFAULT 0,
      error       TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      finished_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Usage log for auditing
    CREATE TABLE IF NOT EXISTS usage_logs (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL,
      task_id     TEXT,
      model       TEXT,
      tokens      INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Indexes
    CREATE INDEX IF NOT EXISTS idx_messages_user    ON messages(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tasks_user       ON tasks(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tasks_status     ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_usage_user       ON usage_logs(user_id, created_at DESC);
  `);

  return db;
}

module.exports = { initDB, getDB };
