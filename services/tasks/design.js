const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { generateDesign } = require('../ai');

const OUTPUT_DIR = path.join(__dirname, '..', '..', 'outputs', 'designs');
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

/**
 * Generate a graphic design and save to disk.
 * Returns { design, path, name, format, model, tokens }
 */
async function createDesign(description, format = 'svg', useOpus = false) {
  const { design, model, tokens } = await generateDesign(description, format, useOpus);

  const ext = format === 'svg' ? '.svg' : '.html';
  const slug = description.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
  const fileName = `${slug}_${uuidv4().slice(0, 8)}${ext}`;
  const outputPath = path.join(OUTPUT_DIR, fileName);

  // Extract just the SVG/HTML tag if needed
  let cleanDesign = design;
  const svgMatch = design.match(/<svg[\s\S]*?<\/svg>/i);
  const htmlMatch = design.match(/<!DOCTYPE[\s\S]*?<\/html>/i);

  if (format === 'svg' && svgMatch) cleanDesign = svgMatch[0];
  else if (format !== 'svg' && htmlMatch) cleanDesign = htmlMatch[0];

  fs.writeFileSync(outputPath, cleanDesign, 'utf8');

  return { design: cleanDesign, path: outputPath, name: fileName, format, model, tokens };
}

module.exports = { createDesign };
