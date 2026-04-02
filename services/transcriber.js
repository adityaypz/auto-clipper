const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../config');

/**
 * Transcriber using faster-whisper with chunked processing
 * Handles videos up to 8+ hours by splitting audio into 10-min chunks
 */
class Transcriber {
    async transcribe(videoPath, workDir, onProgress = () => { }) {
        onProgress(0);

        // Step 1: Extract audio to WAV
        const audioPath = path.join(workDir, 'audio.wav');
        console.log('[Transcriber] Extracting audio...');
        await this.extractAudio(videoPath, audioPath);
        onProgress(10);
        console.log('[Transcriber] Audio extracted');

        // Step 2: Run faster-whisper (auto-chunks if > 15 min)
        const result = await this.runFasterWhisper(audioPath, workDir, (p) => {
            onProgress(10 + p * 0.9);
        });

        onProgress(100);
        console.log(`[Transcriber] Done! ${result.segments.length} segments, lang: ${result.language}`);
        return result;
    }

    async extractAudio(videoPath, outputPath) {
        return new Promise((resolve, reject) => {
            execFile('ffmpeg', [
                '-i', videoPath,
                '-vn',
                '-acodec', 'pcm_s16le',
                '-ar', '16000',
                '-ac', '1',
                '-y',
                outputPath
            ], { maxBuffer: 10 * 1024 * 1024, timeout: 600000 }, (err) => {
                // 10 min timeout for audio extraction (long videos)
                if (err) return reject(new Error(`Audio extraction failed: ${err.message}`));
                resolve(outputPath);
            });
        });
    }

    async runFasterWhisper(audioPath, outputDir, onProgress = () => { }) {
        const scriptPath = path.join(__dirname, '..', 'scripts', 'transcribe.py');
        const langArg = config.WHISPER_LANGUAGE === 'auto' ? 'auto' : config.WHISPER_LANGUAGE;

        return new Promise((resolve, reject) => {
            const proc = spawn('python', [
                scriptPath,
                audioPath,
                outputDir,
                config.WHISPER_MODEL,
                langArg
            ], {
                maxBuffer: 50 * 1024 * 1024 // 50MB for large transcripts
            });

            let stdout = '';

            proc.stdout.on('data', (data) => {
                stdout += data.toString();
            });

            proc.stderr.on('data', (data) => {
                const line = data.toString();

                // Parse PROGRESS:XX from chunked processing
                const progressMatch = line.match(/PROGRESS:(\d+)/);
                if (progressMatch) {
                    onProgress(parseInt(progressMatch[1]) / 100);
                }

                // Parse chunk progress  
                const chunkMatch = line.match(/Chunk (\d+)\/(\d+)/);
                if (chunkMatch) {
                    const current = parseInt(chunkMatch[1]);
                    const total = parseInt(chunkMatch[2]);
                    onProgress(current / total);
                }

                // Log to server console
                if (line.includes('[Transcriber]')) {
                    process.stderr.write(line);
                }
            });

            proc.on('close', (code) => {
                if (code !== 0) {
                    return reject(new Error(`Transcription failed (code ${code})`));
                }

                try {
                    const jsonStr = stdout.trim().split('\n').pop();
                    const data = JSON.parse(jsonStr);
                    onProgress(1);
                    resolve({
                        segments: data.segments || [],
                        text: data.text || '',
                        language: data.language || 'unknown'
                    });
                } catch (e) {
                    // Fallback: read from file
                    const jsonFile = path.join(outputDir, 'transcript.json');
                    try {
                        const raw = fs.readFileSync(jsonFile, 'utf-8');
                        const data = JSON.parse(raw);
                        resolve({
                            segments: data.segments || [],
                            text: data.text || '',
                            language: data.language || 'unknown'
                        });
                    } catch (e2) {
                        reject(new Error(`Failed to parse transcript: ${e.message}`));
                    }
                }
            });

            proc.on('error', (err) => {
                reject(new Error(`Failed to start transcriber: ${err.message}`));
            });

            // No timeout here - long videos legitimately take hours
            // The Python script handles chunking internally
        });
    }
}

module.exports = new Transcriber();
