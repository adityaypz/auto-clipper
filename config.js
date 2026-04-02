const path = require('path');
const os = require('os');

module.exports = {
  // Server
  PORT: process.env.PORT || 3000,

  // Directories
  TEMP_DIR: path.join(os.tmpdir(), 'clipper-temp'),
  OUTPUT_DIR: path.join(__dirname, 'output'),

  // Whisper
  WHISPER_MODEL: process.env.WHISPER_MODEL || 'base',
  WHISPER_LANGUAGE: 'auto',

  // Clip settings — duration follows detected moment, not forced
  CLIP_PADDING_BEFORE: 1.5,   // seconds padding before moment
  CLIP_PADDING_AFTER: 1.5,    // seconds padding after moment
  MIN_CLIP_DURATION: 5,       // absolute minimum (< 5s is useless)
  MAX_CLIP_DURATION: 90,      // platform max (TikTok = 3min, but 90s is sweet spot)
  MAX_CLIPS: 15,              // max clips per video
  MERGE_GAP: 6,               // merge moments within 6s of each other

  // Scoring thresholds
  MIN_SCORE_THRESHOLD: 3,

  // Analysis
  ENERGY_WINDOW_SIZE: 3,      // seconds per analysis window
  SCENE_THRESHOLD: 25,

  // Long video settings
  MAX_DOWNLOAD_QUALITY: 720,
  LONG_VIDEO_THRESHOLD: 1800,

  // Video output
  OUTPUT_FORMATS: {
    vertical: { width: 1080, height: 1920, label: '9:16 (TikTok/Shorts)' },
    horizontal: { width: 1920, height: 1080, label: '16:9 (YouTube)' },
    square: { width: 1080, height: 1080, label: '1:1 (Instagram)' }
  }
};
