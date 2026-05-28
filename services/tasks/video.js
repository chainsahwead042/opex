const ffmpeg = require('fluent-ffmpeg');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { generateVideoAI, pollRunwayJob } = require('../ai');

const OUTPUT_DIR = path.join(__dirname, '..', '..', 'outputs', 'videos');
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

/**
 * Parse AI-generated FFmpeg instructions and execute them.
 * instructions: string describing what to do with the video
 * inputPath: path to the uploaded video file
 */
async function editVideo(inputPath, instructions, outputName = null) {
  return new Promise((resolve, reject) => {
    const outFile = outputName || `edited_${uuidv4()}.mp4`;
    const outputPath = path.join(OUTPUT_DIR, outFile);

    const cmd = ffmpeg(inputPath);

    const lower = instructions.toLowerCase();

    // Apply transformations based on natural language instructions
    if (lower.includes('trim') || lower.includes('cut')) {
      const startMatch = instructions.match(/from\s+(\d+)/i);
      const endMatch = instructions.match(/to\s+(\d+)/i);
      const durationMatch = instructions.match(/(\d+)\s*seconds?/i);

      if (startMatch) cmd.seekInput(parseInt(startMatch[1]));
      if (durationMatch) cmd.duration(parseInt(durationMatch[1]));
      else if (endMatch && startMatch) cmd.duration(parseInt(endMatch[1]) - parseInt(startMatch[1]));
    }

    if (lower.includes('mute') || lower.includes('no audio') || lower.includes('remove audio')) {
      cmd.noAudio();
    }

    if (lower.includes('speed up') || lower.includes('faster')) {
      const speedMatch = instructions.match(/(\d+(?:\.\d+)?)[x×]/i);
      const speed = speedMatch ? parseFloat(speedMatch[1]) : 2;
      cmd.videoFilters(`setpts=${1/speed}*PTS`);
      cmd.audioFilters(`atempo=${Math.min(speed, 2)}`);
    }

    if (lower.includes('slow') || lower.includes('slower')) {
      const speedMatch = instructions.match(/(\d+(?:\.\d+)?)[x×]/i);
      const speed = speedMatch ? parseFloat(speedMatch[1]) : 0.5;
      cmd.videoFilters(`setpts=${1/speed}*PTS`);
      cmd.audioFilters(`atempo=${Math.max(speed, 0.5)}`);
    }

    if (lower.includes('grayscale') || lower.includes('black and white') || lower.includes('b&w')) {
      cmd.videoFilters('hue=s=0');
    }

    if (lower.includes('flip horizontal') || lower.includes('mirror')) {
      cmd.videoFilters('hflip');
    }

    if (lower.includes('flip vertical')) {
      cmd.videoFilters('vflip');
    }

    if (lower.includes('rotate 90') || lower.includes('turn right')) {
      cmd.videoFilters('transpose=1');
    }

    if (lower.includes('rotate 180')) {
      cmd.videoFilters('transpose=2,transpose=2');
    }

    if (lower.includes('720p') || lower.includes('hd')) {
      cmd.size('1280x720');
    }

    if (lower.includes('1080p') || lower.includes('full hd')) {
      cmd.size('1920x1080');
    }

    if (lower.includes('480p') || lower.includes('compress')) {
      cmd.size('854x480').videoBitrate('800k');
    }

    if (lower.includes('gif')) {
      const gifPath = outputPath.replace('.mp4', '.gif');
      cmd.fps(10).size('480x?').output(gifPath).on('end', () => resolve({ path: gifPath, name: path.basename(gifPath) })).run();
      return;
    }

    cmd
      .output(outputPath)
      .on('end', () => resolve({ path: outputPath, name: outFile }))
      .on('error', reject)
      .run();
  });
}

/**
 * Generate a video using RunwayML.
 * Returns the job ID; caller must poll for completion.
 */
async function generateVideo(prompt) {
  const job = await generateVideoAI(prompt);
  return job;
}

/**
 * Poll RunwayML until video is ready. Returns the video URL.
 */
async function waitForGeneratedVideo(jobId, maxWaitMs = 300000) {
  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitMs) {
    const job = await pollRunwayJob(jobId);
    if (job.status === 'SUCCEEDED') return job.output?.[0];
    if (job.status === 'FAILED') throw new Error(`RunwayML job failed: ${job.failure}`);
    await new Promise(r => setTimeout(r, 5000));
  }
  throw new Error('Video generation timed out');
}

/**
 * Extract audio from video.
 */
async function extractAudio(inputPath) {
  return new Promise((resolve, reject) => {
    const outFile = `audio_${uuidv4()}.mp3`;
    const outputPath = path.join(OUTPUT_DIR, outFile);

    ffmpeg(inputPath)
      .noVideo()
      .output(outputPath)
      .on('end', () => resolve({ path: outputPath, name: outFile }))
      .on('error', reject)
      .run();
  });
}

module.exports = { editVideo, generateVideo, waitForGeneratedVideo, extractAudio };
