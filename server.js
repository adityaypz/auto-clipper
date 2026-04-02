const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const config = require('./config');

// Services
const downloader = require('./services/downloader');
const transcriber = require('./services/transcriber');
const analyzer = require('./services/analyzer');
const clipper = require('./services/clipper');
const subtitler = require('./services/subtitler');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure directories exist
fs.mkdirSync(config.TEMP_DIR, { recursive: true });
fs.mkdirSync(config.OUTPUT_DIR, { recursive: true });

// In-memory job store
const jobs = new Map();

// SSE clients per job
const sseClients = new Map();

/**
 * Broadcast progress update to all SSE clients for a job
 */
function broadcastProgress(jobId, data) {
    const clients = sseClients.get(jobId) || [];
    const payload = `data: ${JSON.stringify(data)}\n\n`;
    clients.forEach(res => res.write(payload));
}

/**
 * POST /api/process - Start processing a video URL
 */
app.post('/api/process', async (req, res) => {
    const { url, format = 'vertical', subtitleTemplate = 'bold_impact' } = req.body;

    if (!url) {
        return res.status(400).json({ error: 'URL is required' });
    }

    const jobId = uuidv4();
    const jobDir = path.join(config.TEMP_DIR, jobId);
    const outputDir = path.join(config.OUTPUT_DIR, jobId);

    const job = {
        id: jobId,
        url,
        format,
        subtitleTemplate,
        status: 'queued',
        step: '',
        progress: 0,
        clips: [],
        error: null,
        createdAt: new Date().toISOString(),
        videoTitle: '',
        transcript: null,
        moments: []
    };
    jobs.set(jobId, job);

    res.json({ jobId, status: 'queued' });

    // Start processing pipeline in background
    processVideo(jobId, url, jobDir, outputDir, format, subtitleTemplate).catch(err => {
        const j = jobs.get(jobId);
        if (j) {
            j.status = 'error';
            j.error = err.message;
            broadcastProgress(jobId, { status: 'error', error: err.message });
        }
    });
});

/**
 * GET /api/events/:jobId - SSE stream for real-time progress
 */
app.get('/api/events/:jobId', (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
    });

    // Send current state
    res.write(`data: ${JSON.stringify({
        status: job.status,
        step: job.step,
        progress: job.progress,
        videoTitle: job.videoTitle
    })}\n\n`);

    // Register client
    if (!sseClients.has(jobId)) sseClients.set(jobId, []);
    sseClients.get(jobId).push(res);

    req.on('close', () => {
        const clients = sseClients.get(jobId) || [];
        sseClients.set(jobId, clients.filter(c => c !== res));
    });
});

/**
 * GET /api/jobs/:jobId - Get job status
 */
app.get('/api/jobs/:jobId', (req, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    res.json({
        id: job.id,
        status: job.status,
        step: job.step,
        progress: job.progress,
        videoTitle: job.videoTitle,
        clips: job.clips.map(c => ({
            index: c.index,
            filename: c.filename,
            moment: c.moment,
            hasSubtitles: !!c.subtitledPath
        })),
        moments: job.moments,
        error: job.error
    });
});

/**
 * GET /api/jobs/:jobId/clips - Get all clips for a job
 */
app.get('/api/jobs/:jobId/clips', (req, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job.clips.map(c => ({
        index: c.index,
        filename: c.filename,
        moment: c.moment,
        hasSubtitles: !!c.subtitledPath,
        downloadUrl: `/api/clips/${job.id}/${c.index}/download`,
        previewUrl: `/api/clips/${job.id}/${c.index}/preview`
    })));
});

/**
 * GET /api/clips/:jobId/:clipIndex/preview - Stream clip preview
 */
app.get('/api/clips/:jobId/:clipIndex/preview', (req, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    const clipIndex = parseInt(req.params.clipIndex);
    const clip = job.clips.find(c => c.index === clipIndex);
    if (!clip) return res.status(404).json({ error: 'Clip not found' });

    const filePath = clip.subtitledPath || clip.clipPath;
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });

    const stat = fs.statSync(filePath);
    const range = req.headers.range;

    if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
        res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': 'video/mp4'
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
        res.writeHead(200, {
            'Content-Length': stat.size,
            'Content-Type': 'video/mp4'
        });
        fs.createReadStream(filePath).pipe(res);
    }
});

/**
 * GET /api/clips/:jobId/:clipIndex/download - Download clip
 */
app.get('/api/clips/:jobId/:clipIndex/download', (req, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    const clipIndex = parseInt(req.params.clipIndex);
    const clip = job.clips.find(c => c.index === clipIndex);
    if (!clip) return res.status(404).json({ error: 'Clip not found' });

    const filePath = clip.subtitledPath || clip.clipPath;
    const downloadName = `${job.videoTitle || 'clip'}_${clipIndex + 1}.mp4`.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.download(filePath, downloadName);
});

/**
 * POST /api/jobs/:jobId/resubtitle - Re-apply subtitles with different template
 */
app.post('/api/jobs/:jobId/resubtitle', async (req, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (job.status !== 'done') return res.status(400).json({ error: 'Job not complete' });

    const { template = 'bold_impact' } = req.body;

    try {
        job.status = 'processing';
        job.step = 'resubtitling';
        broadcastProgress(job.id, { status: 'processing', step: 'resubtitling', progress: 0 });

        for (let i = 0; i < job.clips.length; i++) {
            const clip = job.clips[i];
            const assPath = clip.clipPath.replace('.mp4', `_${template}.ass`);
            const subPath = clip.clipPath.replace('.mp4', `_${template}_sub.mp4`);

            await subtitler.generateASS(
                job.transcript.segments,
                clip.moment.start,
                clip.moment.end,
                template,
                assPath
            );

            await subtitler.burnSubtitles(clip.clipPath, assPath, subPath);
            clip.subtitledPath = subPath;

            broadcastProgress(job.id, {
                status: 'processing',
                step: 'resubtitling',
                progress: Math.round(((i + 1) / job.clips.length) * 100)
            });
        }

        job.status = 'done';
        job.subtitleTemplate = template;
        broadcastProgress(job.id, { status: 'done', step: 'complete', progress: 100 });
        res.json({ success: true });
    } catch (err) {
        job.status = 'error';
        job.error = err.message;
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/templates - Get available subtitle templates
 */
app.get('/api/templates', (req, res) => {
    res.json(subtitler.getTemplates());
});

/**
 * Main processing pipeline
 */
async function processVideo(jobId, url, jobDir, outputDir, format, subtitleTemplate) {
    const job = jobs.get(jobId);

    const updateStep = (step, progress) => {
        job.step = step;
        job.progress = progress;
        job.status = 'processing';
        broadcastProgress(jobId, { status: 'processing', step, progress, videoTitle: job.videoTitle });
    };

    try {
        // Step 1: Download
        updateStep('downloading', 0);
        const { filePath: videoPath, title, duration } = await downloader.download(url, jobDir, (p) => {
            updateStep('downloading', p);
        });
        job.videoTitle = title;
        updateStep('downloading', 100);

        // Step 2: Transcribe
        updateStep('transcribing', 0);
        const transcript = await transcriber.transcribe(videoPath, jobDir, (p) => {
            updateStep('transcribing', p);
        });
        job.transcript = transcript;
        updateStep('transcribing', 100);

        // Step 3: Analyze for viral moments
        updateStep('analyzing', 0);
        const moments = await analyzer.analyze(videoPath, transcript, jobDir, (p) => {
            updateStep('analyzing', p);
        });
        job.moments = moments;
        updateStep('analyzing', 100);

        if (moments.length === 0) {
            job.status = 'done';
            job.step = 'complete';
            job.progress = 100;
            broadcastProgress(jobId, { status: 'done', step: 'no_clips', progress: 100, message: 'Tidak ditemukan momen viral. Coba turunkan threshold di config.' });
            return;
        }

        // Step 4: Cut clips
        updateStep('clipping', 0);
        const clips = await clipper.createClips(videoPath, moments, outputDir, format, (p) => {
            updateStep('clipping', p);
        });
        job.clips = clips;
        updateStep('clipping', 100);

        // Step 5: Add subtitles
        updateStep('subtitling', 0);
        for (let i = 0; i < clips.length; i++) {
            const clip = clips[i];
            const assPath = path.join(outputDir, `clip_${String(i + 1).padStart(2, '0')}.ass`);
            const subtitledPath = path.join(outputDir, `clip_${String(i + 1).padStart(2, '0')}_sub.mp4`);

            await subtitler.generateASS(
                transcript.segments,
                clip.moment.start,
                clip.moment.end,
                subtitleTemplate,
                assPath
            );

            await subtitler.burnSubtitles(clip.clipPath, assPath, subtitledPath);
            clip.subtitledPath = subtitledPath;

            updateStep('subtitling', Math.round(((i + 1) / clips.length) * 100));
        }

        // Done!
        job.status = 'done';
        job.step = 'complete';
        job.progress = 100;
        broadcastProgress(jobId, { status: 'done', step: 'complete', progress: 100, clipCount: clips.length });

    } catch (err) {
        console.error(`[Job ${jobId}] Pipeline error at step "${job.step}":`, err.message);
        job.status = 'error';
        job.error = err.message;
        job.step = 'error';
        broadcastProgress(jobId, { status: 'error', error: err.message });
        throw err;
    }
}

// Start server
app.listen(config.PORT, () => {
    console.log(`\n🎬 Auto Clipper running at http://localhost:${config.PORT}`);
    console.log(`📁 Output directory: ${config.OUTPUT_DIR}`);
    console.log(`🌡️  Temp directory: ${config.TEMP_DIR}\n`);
});
