const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { generateCode } = require('../ai');

const OUTPUT_DIR = path.join(__dirname, '..', '..', 'outputs', 'code');
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const EXTENSIONS = {
  html:    '.html',
  react:   '.jsx',
  node:    '.js',
  python:  '.py',
  css:     '.css',
  express: '.js',
  vue:     '.vue'
};

/**
 * Generate code and save to disk.
 * Returns { code, path, name, language, model, tokens }
 */
async function buildCode(description, language = 'html', useOpus = false, taskId = null) {
  const { code, model, tokens } = await generateCode(description, language, useOpus);

  const ext = EXTENSIONS[language.toLowerCase()] || '.txt';
  const slug = description.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
  const fileName = `${slug}_${uuidv4().slice(0, 8)}${ext}`;
  const outputPath = path.join(OUTPUT_DIR, fileName);

  fs.writeFileSync(outputPath, code, 'utf8');

  return { code, path: outputPath, name: fileName, language, model, tokens };
}

/**
 * Create a multi-file project zip.
 * files: [{ name, content }]
 */
async function saveProject(files, projectName = 'project') {
  const projectDir = path.join(OUTPUT_DIR, `${projectName}_${uuidv4().slice(0, 8)}`);
  fs.mkdirSync(projectDir, { recursive: true });

  for (const file of files) {
    const filePath = path.join(projectDir, file.name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, file.content, 'utf8');
  }

  return projectDir;
}

module.exports = { buildCode, saveProject };
