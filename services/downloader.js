const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../config');

/**
 * Download video from YouTube/TikTok using yt-dlp
 */
class Downloader {
    /**
     * Download video and return the output file path
     * @param {string} url - Video URL
     * @param {string} outputDir - Directory to save file
     * @param {function} onProgress - Progress callback (0-100)
     * @returns {Promise<{filePath: string, title: string, duration: number}>}
     */
    async download(url, outputDir, onProgress = () => { }) {
        await fs.promises.mkdir(outputDir, { recursive: true });

        // First get video info
        const info = await this.getInfo(url);
        onProgress(5);

        // For long videos (>30min), cap at 720p to save bandwidth/storage
        const isLong = info.duration > config.LONG_VIDEO_THRESHOLD;
        const maxHeight = isLong ? config.MAX_DOWNLOAD_QUALITY : 1080;
        console.log(`[Downloader] "${info.title}" (${Math.round(info.duration / 60)}min)${isLong ? ' [LONG VIDEO - 720p cap]' : ''}`);

        const outputTemplate = path.join(outputDir, '%(id)s.%(ext)s');

        return new Promise((resolve, reject) => {
            const args = [
                url,
                '-f', `bestvideo[height<=${maxHeight}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${maxHeight}][ext=mp4]/best`,
                '--merge-output-format', 'mp4',
                '-o', outputTemplate,
                '--no-playlist',
                '--newline',
                '--no-warnings',
            ];

            const proc = spawn('python', ['-m', 'yt_dlp', ...args]);
            let lastProgress = 5;

            proc.stdout.on('data', (data) => {
                const line = data.toString();
                // Parse yt-dlp progress: [download]  45.2% of ~50MiB
                const match = line.match(/\[download\]\s+([\d.]+)%/);
                if (match) {
                    const pct = Math.min(95, 5 + parseFloat(match[1]) * 0.9);
                    if (pct > lastProgress) {
                        lastProgress = pct;
                        onProgress(Math.round(pct));
                    }
                }
            });

            let stderr = '';
            proc.stderr.on('data', (data) => { stderr += data.toString(); });

            proc.on('close', async (code) => {
                if (code !== 0) {
                    return reject(new Error(`yt-dlp failed (code ${code}): ${stderr}`));
                }

                // Find the downloaded file
                const files = await fs.promises.readdir(outputDir);
                const videoFile = files.find(f => f.endsWith('.mp4') || f.endsWith('.webm') || f.endsWith('.mkv'));
                if (!videoFile) {
                    return reject(new Error('Downloaded file not found'));
                }

                onProgress(100);
                resolve({
                    filePath: path.join(outputDir, videoFile),
                    title: info.title,
                    duration: info.duration
                });
            });
        });
    }

    /**
     * Get video metadata
     */
    async getInfo(url) {
        return new Promise((resolve, reject) => {
            execFile('python', [
                '-m', 'yt_dlp',
                '--dump-json',
                '--no-download',
                '--no-playlist',
                url
            ], { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
                if (err) return reject(new Error(`Failed to get video info: ${err.message}`));
                try {
                    const data = JSON.parse(stdout);
                    resolve({
                        title: data.title || 'Untitled',
                        duration: data.duration || 0,
                        thumbnail: data.thumbnail || '',
                        uploader: data.uploader || '',
                        id: data.id || ''
                    });
                } catch (e) {
                    reject(new Error('Failed to parse video info'));
                }
            });
        });
    }
}

module.exports = new Downloader();
