const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { getDB } = require('../db/database');
const authMiddleware = require('../middleware/auth');
const { usageMiddleware, deductCredit } = require('../middleware/usage');
const { classifyAndRoute, generateCode, generateDesign, generateReply } = require('../services/ai');
const { buildCode } = require('../services/tasks/code');
const { createDesign } = require('../services/tasks/design');
const { editVideo, generateVideo, waitForGeneratedVideo } = require('../services/tasks/video');

const router = express.Router();

// Multer for file uploads
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => cb(null, `${uuidv4()}_${file.originalname}`)
});
const upload = multer({ storage, limits: { fileSize: 500 * 1024 * 1024 } }); // 500MB

router.use(authMiddleware);

// POST /api/tasks/run — main task dispatcher
router.post('/run', usageMiddleware, async (req, res) => {
  const { prompt, type, language, format, platform, replyTo } = req.body;
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });

  const userId = req.user.id;
  const useOpus = req.canUseOpus;
  const db = getDB();

  // Create task record
  const taskId = uuidv4();
  db.prepare(`
    INSERT INTO tasks (id, user_id, type, prompt, status)
    VALUES (?, ?, ?, ?, 'running')
  `).run(taskId, userId, type || 'auto', prompt);

  // Respond immediately with task ID — client polls or listens via Socket.io
  res.json({ taskId, status: 'running' });

  // Process in background
  const io = req.app.get('io');
  processTask({ taskId, userId, prompt, type, language, format, platform, replyTo, useOpus, db, io });
});

async function processTask({ taskId, userId, prompt, type, language, format, platform, replyTo, useOpus, db, io }) {
  let result = '';
  let resultPath = null;
  let model = '';
  let tokens = 0;

  try {
    // Auto-classify if type not specified
    let taskType = type;
    if (!taskType || taskType === 'auto') {
      const classified = await classifyAndRoute(prompt, '', useOpus);
      taskType = classified.decision.type;
      tokens += classified.tokens;
      model = classified.model;

      // If the AI just returned a direct reply, use it
      if (taskType === 'reply' && classified.decision.payload) {
        result = classified.decision.payload;
        goto_save(db, taskId, result, resultPath, model, tokens, null, io, userId);
        return;
      }
    }

    // Execute based on type
    if (taskType === 'code') {
      const lang = language || 'html';
      const built = await buildCode(prompt, lang, useOpus, taskId);
      result = built.code;
      resultPath = built.path;
      model = built.model;
      tokens += built.tokens;

    } else if (taskType === 'design') {
      const fmt = format || 'svg';
      const designed = await createDesign(prompt, fmt, useOpus);
      result = designed.design;
      resultPath = designed.path;
      model = designed.model;
      tokens += designed.tokens;

    } else if (taskType === 'reply') {
      const { reply, model: m, tokens: t } = await generateReply(prompt, '', useOpus);
      result = reply;
      model = m;
      tokens += t;

    } else {
      // Fallback: generate as reply
      const { reply, model: m, tokens: t } = await generateReply(prompt, '', useOpus);
      result = reply;
      model = m;
      tokens += t;
    }

    goto_save(db, taskId, result, resultPath, model, tokens, null, io, userId);

  } catch (err) {
    console.error(`[TASK] Task ${taskId} failed:`, err.message);
    db.prepare(`UPDATE tasks SET status = 'failed', error = ?, finished_at = datetime('now') WHERE id = ?`).run(err.message, taskId);
    io.to(`user:${userId}`).emit('task_failed', { taskId, error: err.message });
  }
}

function goto_save(db, taskId, result, resultPath, model, tokens, error, io, userId) {
  if (error) {
    db.prepare(`UPDATE tasks SET status = 'failed', error = ?, finished_at = datetime('now') WHERE id = ?`).run(error, taskId);
    io.to(`user:${userId}`).emit('task_failed', { taskId, error });
    return;
  }

  db.prepare(`
    UPDATE tasks
    SET status = 'done', result = ?, result_path = ?, model_used = ?, tokens_used = ?, finished_at = datetime('now')
    WHERE id = ?
  `).run(result, resultPath, model, tokens, taskId);

  deductCredit(userId, taskId, model, tokens);

  io.to(`user:${userId}`).emit('task_done', {
    taskId,
    result: result.length > 5000 ? result.slice(0, 5000) + '...[truncated]' : result,
    resultPath,
    model,
    tokens
  });
}

// POST /api/tasks/video — video task with file upload
router.post('/video', usageMiddleware, upload.single('video'), async (req, res) => {
  const { instructions, mode = 'edit', prompt } = req.body;
  const userId = req.user.id;
  const db = getDB();
  const io = req.app.get('io');

  const taskId = uuidv4();
  db.prepare(`INSERT INTO tasks (id, user_id, type, prompt, status) VALUES (?, ?, 'video', ?, 'running')`).run(taskId, userId, instructions || prompt);
  res.json({ taskId, status: 'running' });

  // Background processing
  (async () => {
    try {
      if (mode === 'edit') {
        if (!req.file) throw new Error('No video file uploaded for editing');
        const { path: outPath, name } = await editVideo(req.file.path, instructions);
        db.prepare(`UPDATE tasks SET status='done', result=?, result_path=?, finished_at=datetime('now') WHERE id=?`).run(`Video edited: ${name}`, outPath, taskId);
        deductCredit(userId, taskId, 'ffmpeg', 0);
        io.to(`user:${userId}`).emit('task_done', { taskId, result: `Video edited successfully: ${name}`, resultPath: outPath });

      } else if (mode === 'generate') {
        if (!process.env.RUNWAY_API_KEY) throw new Error('AI video generation requires RUNWAY_API_KEY');
        const job = await generateVideo(prompt);
        const videoUrl = await waitForGeneratedVideo(job.id);
        db.prepare(`UPDATE tasks SET status='done', result=?, finished_at=datetime('now') WHERE id=?`).run(videoUrl, taskId);
        deductCredit(userId, taskId, 'runway', 0);
        io.to(`user:${userId}`).emit('task_done', { taskId, result: videoUrl, isVideo: true });
      }
    } catch (err) {
      db.prepare(`UPDATE tasks SET status='failed', error=?, finished_at=datetime('now') WHERE id=?`).run(err.message, taskId);
      io.to(`user:${userId}`).emit('task_failed', { taskId, error: err.message });
    }
  })();
});

// GET /api/tasks — list user's tasks
router.get('/', (req, res) => {
  const { limit = 50, type } = req.query;
  const db = getDB();

  let query = 'SELECT id, type, prompt, status, model_used, tokens_used, result_path, created_at, finished_at, error FROM tasks WHERE user_id = ?';
  const params = [req.user.id];

  if (type) { query += ' AND type = ?'; params.push(type); }
  query += ' ORDER BY created_at DESC LIMIT ?';
  params.push(parseInt(limit));

  const tasks = db.prepare(query).all(...params);
  res.json({ tasks });
});

// GET /api/tasks/:id — get single task result
router.get('/:id', (req, res) => {
  const db = getDB();
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  res.json({ task });
});

// GET /api/tasks/:id/download — download result file
router.get('/:id/download', (req, res) => {
  const db = getDB();
  const task = db.prepare('SELECT result_path FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);

  if (!task || !task.result_path) return res.status(404).json({ error: 'No file for this task' });

  const fs = require('fs');
  if (!fs.existsSync(task.result_path)) return res.status(404).json({ error: 'File not found on disk' });

  res.download(task.result_path);
});

module.exports = router;
