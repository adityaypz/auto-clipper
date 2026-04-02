const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../config');

/**
 * Video clipper - cuts video into segments
 */
class Clipper {
    /**
     * Cut clips from video
     * @param {string} videoPath - Source video
     * @param {Array} moments - Array of {start, end, ...}
     * @param {string} outputDir - Output directory
     * @param {string} format - 'vertical', 'horizontal', or 'square'
     * @param {function} onProgress
     * @returns {Promise<Array<{clipPath, index, moment}>>}
     */
    async createClips(videoPath, moments, outputDir, format = 'vertical', onProgress = () => { }) {
        await fs.promises.mkdir(outputDir, { recursive: true });
        const clips = [];

        for (let i = 0; i < moments.length; i++) {
            const moment = moments[i];
            const clipFilename = `clip_${String(i + 1).padStart(2, '0')}.mp4`;
            const clipPath = path.join(outputDir, clipFilename);

            await this.cutClip(videoPath, moment.start, moment.end, clipPath, format);

            clips.push({
                index: i,
                clipPath,
                filename: clipFilename,
                moment,
            });

            onProgress(Math.round(((i + 1) / moments.length) * 100));
        }

        return clips;
    }

    /**
     * Cut a single clip with optional format conversion
     */
    async cutClip(inputPath, start, end, outputPath, format = 'vertical') {
        const duration = end - start;
        const fmt = config.OUTPUT_FORMATS[format] || config.OUTPUT_FORMATS.vertical;

        return new Promise((resolve, reject) => {
            const args = [
                '-ss', String(start),
                '-t', String(duration),
                '-i', inputPath,
                '-map', '0:v:0',
                '-map', '0:a:0?',  // optional audio
            ];

            // Add crop/scale for vertical format
            if (format === 'vertical') {
                args.push(
                    '-vf', `scale=${fmt.width}:${fmt.height}:force_original_aspect_ratio=increase,crop=${fmt.width}:${fmt.height}`
                );
            } else if (format === 'square') {
                args.push(
                    '-vf', `scale=${fmt.width}:${fmt.height}:force_original_aspect_ratio=increase,crop=${fmt.width}:${fmt.height}`
                );
            } else {
                // horizontal - just scale
                args.push(
                    '-vf', `scale=${fmt.width}:${fmt.height}:force_original_aspect_ratio=decrease,pad=${fmt.width}:${fmt.height}:(ow-iw)/2:(oh-ih)/2`
                );
            }

            args.push(
                '-c:v', 'libx264',
                '-preset', 'fast',
                '-crf', '23',
                '-c:a', 'aac',
                '-b:a', '128k',
                '-movflags', '+faststart',
                '-y',
                outputPath
            );

            execFile('ffmpeg', args, { maxBuffer: 10 * 1024 * 1024, timeout: 300000 }, (err) => {
                if (err) return reject(new Error(`Clip failed: ${err.message}`));
                console.log(`[Clipper] Created: ${outputPath}`);
                resolve(outputPath);
            });
        });
    }
}

module.exports = new Clipper();
