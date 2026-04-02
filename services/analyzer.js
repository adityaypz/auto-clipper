const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../config');

/**
 * Algorithmic viral moment analyzer v2
 * Features: audio energy, speech pace, scene changes, hook detection,
 * emotional keyword detection, laughter/exclamation detection
 */
class Analyzer {
    constructor() {
        // Emotional/viral keywords (multi-language)
        this.hookKeywords = [
            // English hooks
            'amazing', 'incredible', 'insane', 'crazy', 'unbelievable', 'shocking',
            'secret', 'hack', 'trick', 'mistake', 'never', 'always', 'worst', 'best',
            'how to', 'why', 'what if', 'did you know', 'listen', 'watch this',
            'oh my god', 'wait', 'stop', 'look', 'seriously', 'literally',
            'breaking', 'finally', 'actually', 'honestly', 'truth',
            // Bahasa Indonesia hooks
            'gila', 'parah', 'anjir', 'astaga', 'buset', 'mantap', 'keren',
            'rahasia', 'trik', 'tips', 'jangan', 'harus', 'wajib', 'penting',
            'serius', 'beneran', 'ternyata', 'tau ga', 'liat', 'denger',
            'pertama', 'terbaik', 'terburuk', 'viral', 'trending',
        ];

        // Exclamation/emphasis patterns
        this.exclamationPatterns = [
            /!{2,}/,        // Multiple exclamation marks
            /\?{2,}/,       // Multiple question marks
            /\.{3,}/,       // Ellipsis
            /[A-Z]{3,}/,    // ALL CAPS words
            /ha{2,}/i,      // Laughter: haha, hahaha
            /wk{2,}/i,      // Indonesian laughter: wkwk
            /lol/i,
            /lmao/i,
        ];
    }

    async analyze(videoPath, transcript, workDir, onProgress = () => { }) {
        onProgress(0);
        const duration = await this.getVideoDuration(videoPath);
        console.log(`[Analyzer] Video duration: ${duration.toFixed(1)}s`);

        // Step 1: Audio energy (parallel chunks, fast)
        console.log('[Analyzer] Analyzing audio energy...');
        const energyData = await this.getAudioEnergyParallel(videoPath, duration);
        onProgress(35);
        console.log(`[Analyzer] Got ${energyData.length} energy data points`);

        // Step 2: Scene changes (skip for long videos - too slow)
        let sceneChanges = [];
        const isLongVideo = duration > (config.LONG_VIDEO_THRESHOLD || 1800);
        if (!isLongVideo) {
            console.log('[Analyzer] Detecting scene changes...');
            sceneChanges = await this.detectSceneChanges(videoPath);
            console.log(`[Analyzer] Found ${sceneChanges.length} scene changes`);
        } else {
            console.log(`[Analyzer] Skipping scene detection for long video (${Math.round(duration / 60)}min)`);
        }
        onProgress(50);

        // Step 3: Speech analysis (from transcript, instant)
        const speechPace = this.analyzeSpeechPace(transcript.segments);
        const silences = this.detectSilences(transcript.segments);
        const hooks = this.detectHooks(transcript.segments);
        const emotions = this.detectEmotions(transcript.segments);
        onProgress(65);
        console.log(`[Analyzer] Found ${hooks.length} hook phrases, ${emotions.length} emotional moments`);

        // Step 4: Build heatmap
        console.log('[Analyzer] Building composite heatmap...');
        const moments = this.buildHeatmap(
            energyData, sceneChanges, speechPace, silences, hooks, emotions,
            duration, transcript.segments
        );
        onProgress(85);

        // Step 5: Rank and filter
        const clips = this.rankAndFilter(moments, duration);
        onProgress(100);
        console.log(`[Analyzer] Final result: ${clips.length} clips`);

        return clips;
    }

    /**
     * Parallel audio energy extraction - split into chunks, run simultaneously
     */
    async getAudioEnergyParallel(videoPath, duration) {
        // For long videos, limit chunks to avoid spawning too many FFmpeg processes
        const numChunks = Math.min(60, Math.max(5, Math.ceil(duration / 15)));
        const chunkDur = duration / numChunks;

        console.log(`[Analyzer] Measuring energy in ${numChunks} parallel chunks...`);

        const promises = [];
        for (let i = 0; i < numChunks; i++) {
            const start = i * chunkDur;
            promises.push(
                this.measureChunkVolume(videoPath, start, chunkDur)
                    .then(vol => ({ time: start + chunkDur / 2, energy: vol }))
                    .catch(() => ({ time: start + chunkDur / 2, energy: -50 }))
            );
        }

        // Run all in parallel
        return Promise.all(promises);
    }

    measureChunkVolume(videoPath, start, duration) {
        return new Promise((resolve) => {
            execFile('ffmpeg', [
                '-ss', String(start),
                '-t', String(duration),
                '-i', videoPath,
                '-af', 'volumedetect',
                '-f', 'null', '-'
            ], { maxBuffer: 5 * 1024 * 1024, timeout: 15000 }, (err, stdout, stderr) => {
                const output = (stderr || '') + (stdout || '');
                const meanMatch = output.match(/mean_volume:\s*(-?[\d.]+)/);
                const maxMatch = output.match(/max_volume:\s*(-?[\d.]+)/);
                // Use a blend of mean and max volume
                const mean = meanMatch ? parseFloat(meanMatch[1]) : -50;
                const max = maxMatch ? parseFloat(maxMatch[1]) : -30;
                resolve(mean * 0.6 + max * 0.4); // Weighted blend
            });
        });
    }

    async detectSceneChanges(videoPath) {
        return new Promise((resolve) => {
            const threshold = config.SCENE_THRESHOLD / 100;
            execFile('ffmpeg', [
                '-i', videoPath,
                '-filter:v', `select='gt(scene\\,${threshold})',showinfo`,
                '-f', 'null', '-'
            ], { maxBuffer: 10 * 1024 * 1024, timeout: 90000 }, (err, stdout, stderr) => {
                const changes = [];
                const output = (stderr || '') + (stdout || '');
                for (const line of output.split('\n')) {
                    const match = line.match(/pts_time:([\d.]+)/);
                    if (match) changes.push(parseFloat(match[1]));
                }
                resolve(changes);
            });
        });
    }

    analyzeSpeechPace(segments) {
        return segments
            .filter(seg => (seg.end - seg.start) > 0.3)
            .map(seg => {
                const duration = seg.end - seg.start;
                const wordCount = seg.text.split(/\s+/).filter(w => w.length > 0).length;
                return {
                    start: seg.start,
                    end: seg.end,
                    time: (seg.start + seg.end) / 2,
                    pace: wordCount / duration,
                    wordCount
                };
            });
    }

    detectSilences(segments) {
        const silences = [];
        for (let i = 1; i < segments.length; i++) {
            const gap = segments[i].start - segments[i - 1].end;
            if (gap > 0.8) {
                silences.push({
                    start: segments[i - 1].end,
                    end: segments[i].start,
                    duration: gap,
                    afterTime: segments[i].start
                });
            }
        }
        return silences;
    }

    /**
     * Detect hook phrases - strong opening statements
     */
    detectHooks(segments) {
        const hooks = [];
        for (const seg of segments) {
            const text = seg.text.toLowerCase();
            let hookScore = 0;
            const matchedKeywords = [];

            for (const keyword of this.hookKeywords) {
                if (text.includes(keyword)) {
                    hookScore += 1;
                    matchedKeywords.push(keyword);
                }
            }

            // Questions are engaging
            if (text.includes('?')) hookScore += 0.5;

            // Short punchy statements (< 10 words) score higher
            const wordCount = seg.text.split(/\s+/).length;
            if (wordCount <= 8 && hookScore > 0) hookScore += 0.5;

            if (hookScore > 0) {
                hooks.push({
                    start: seg.start,
                    end: seg.end,
                    time: (seg.start + seg.end) / 2,
                    score: hookScore,
                    keywords: matchedKeywords
                });
            }
        }
        return hooks;
    }

    /**
     * Detect emotional/exclamation moments
     */
    detectEmotions(segments) {
        const emotions = [];
        for (const seg of segments) {
            let emotionScore = 0;

            for (const pattern of this.exclamationPatterns) {
                if (pattern.test(seg.text)) {
                    emotionScore += 1;
                }
            }

            // Exclamation marks
            const exclamCount = (seg.text.match(/!/g) || []).length;
            emotionScore += exclamCount * 0.3;

            // All-caps ratio
            const capsRatio = (seg.text.match(/[A-Z]/g) || []).length / Math.max(seg.text.length, 1);
            if (capsRatio > 0.5 && seg.text.length > 5) emotionScore += 1;

            if (emotionScore > 0) {
                emotions.push({
                    start: seg.start,
                    end: seg.end,
                    time: (seg.start + seg.end) / 2,
                    score: emotionScore
                });
            }
        }
        return emotions;
    }

    async getVideoDuration(videoPath) {
        return new Promise((resolve) => {
            execFile('ffprobe', [
                '-v', 'quiet',
                '-show_entries', 'format=duration',
                '-of', 'csv=p=0',
                videoPath
            ], { timeout: 10000 }, (err, stdout) => {
                if (err) return resolve(60);
                resolve(parseFloat(stdout.trim()) || 60);
            });
        });
    }

    /**
     * Build composite heatmap with all signals
     */
    buildHeatmap(energyData, sceneChanges, speechPace, silences, hooks, emotions, duration, segments) {
        // Use larger window for long videos to keep heatmap manageable
        const isLong = duration > (config.LONG_VIDEO_THRESHOLD || 1800);
        const windowSize = isLong ? 10 : config.ENERGY_WINDOW_SIZE;
        const numWindows = Math.ceil(duration / windowSize);
        console.log(`[Analyzer] Heatmap: ${numWindows} windows of ${windowSize}s each`);
        const heatmap = Array.from({ length: numWindows }, (_, i) => ({
            start: i * windowSize,
            end: Math.min((i + 1) * windowSize, duration),
            energyScore: 0,
            sceneScore: 0,
            paceScore: 0,
            silenceScore: 0,
            hookScore: 0,
            emotionScore: 0,
            totalScore: 0,
            reasons: [],
            category: 'general'
        }));

        // 1. Energy
        if (energyData.length > 0) {
            const values = energyData.map(e => e.energy);
            const minE = Math.min(...values);
            const maxE = Math.max(...values);
            const rangeE = maxE - minE || 1;

            for (const p of energyData) {
                const idx = Math.min(Math.floor(p.time / windowSize), numWindows - 1);
                if (idx >= 0) {
                    heatmap[idx].energyScore = Math.max(heatmap[idx].energyScore, (p.energy - minE) / rangeE);
                }
            }
        }

        // 2. Scene changes
        for (const t of sceneChanges) {
            const idx = Math.min(Math.floor(t / windowSize), numWindows - 1);
            if (idx >= 0) heatmap[idx].sceneScore = Math.min(heatmap[idx].sceneScore + 0.35, 1);
        }

        // 3. Speech pace
        if (speechPace.length > 0) {
            const paces = speechPace.map(s => s.pace);
            const avg = paces.reduce((a, b) => a + b, 0) / paces.length;
            const std = Math.sqrt(paces.reduce((a, b) => a + (b - avg) ** 2, 0) / paces.length) || 1;

            for (const sp of speechPace) {
                const idx = Math.min(Math.floor(sp.time / windowSize), numWindows - 1);
                if (idx >= 0) {
                    const z = (sp.pace - avg) / std;
                    heatmap[idx].paceScore = Math.max(heatmap[idx].paceScore, Math.min(1, (z + 1) / 3));
                }
            }
        }

        // 4. Silences (dramatic pauses)
        for (const s of silences) {
            const idx = Math.min(Math.floor(s.afterTime / windowSize), numWindows - 1);
            if (idx >= 0) {
                heatmap[idx].silenceScore = Math.min(1, s.duration / 3);
                heatmap[idx].reasons.push('dramatic_pause');
            }
        }

        // 5. Hooks
        for (const h of hooks) {
            const idx = Math.min(Math.floor(h.time / windowSize), numWindows - 1);
            if (idx >= 0) {
                heatmap[idx].hookScore = Math.max(heatmap[idx].hookScore, Math.min(1, h.score / 3));
                heatmap[idx].reasons.push('hook_phrase');
            }
        }

        // 6. Emotions
        for (const e of emotions) {
            const idx = Math.min(Math.floor(e.time / windowSize), numWindows - 1);
            if (idx >= 0) {
                heatmap[idx].emotionScore = Math.max(heatmap[idx].emotionScore, Math.min(1, e.score / 2));
                heatmap[idx].reasons.push('emotional');
            }
        }

        // Composite scoring
        for (const h of heatmap) {
            h.totalScore = (
                h.energyScore * 3.0 +    // Audio energy
                h.sceneScore * 1.5 +     // Scene changes
                h.paceScore * 2.0 +      // Speech pace
                h.silenceScore * 1.5 +   // Dramatic pauses
                h.hookScore * 3.0 +      // Hook keywords (very important!)
                h.emotionScore * 2.0     // Emotional content
            );

            // Categorize
            if (h.energyScore > 0.7) h.reasons.push('high_energy');
            if (h.sceneScore > 0.5) h.reasons.push('visual_action');
            if (h.paceScore > 0.6) h.reasons.push('fast_speech');

            if (h.hookScore > 0.5) h.category = 'hook';
            else if (h.emotionScore > 0.5 && h.energyScore > 0.5) h.category = 'excitement';
            else if (h.silenceScore > 0.4) h.category = 'punchline';
            else if (h.sceneScore > 0.5) h.category = 'action';
            else if (h.paceScore > 0.6) h.category = 'engaging';
        }

        return this.groupMoments(heatmap, segments);
    }

    groupMoments(heatmap, segments) {
        // Adaptive threshold
        const scores = heatmap.map(h => h.totalScore).filter(s => s > 0);
        let threshold = 2;
        if (scores.length > 0) {
            const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
            const std = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
            threshold = Math.max(1.5, mean + std * 0.2);
        }
        console.log(`[Analyzer] Using adaptive threshold: ${threshold.toFixed(2)}`);

        // Step 1: Find all above-threshold windows
        const hotWindows = [];
        for (const h of heatmap) {
            if (h.totalScore >= threshold) {
                hotWindows.push(h);
            }
        }

        if (hotWindows.length === 0 && heatmap.length > 0) {
            console.log('[Analyzer] No windows above threshold, picking top windows...');
            const sorted = [...heatmap].sort((a, b) => b.totalScore - a.totalScore);
            hotWindows.push(...sorted.slice(0, Math.min(8, sorted.length)).filter(w => w.totalScore > 0));
        }

        // Step 2: Group consecutive/nearby windows into moments
        // Merge windows that are within MERGE_GAP seconds of each other
        const mergeGap = config.MERGE_GAP || 8;
        const rawMoments = [];
        let current = null;

        // Sort by start time
        hotWindows.sort((a, b) => a.start - b.start);

        for (const h of hotWindows) {
            if (!current) {
                current = {
                    start: h.start,
                    end: h.end,
                    peakScore: h.totalScore,
                    avgScore: h.totalScore,
                    windowCount: 1,
                    reasons: [...h.reasons],
                    category: h.category
                };
            } else if (h.start - current.end <= mergeGap) {
                // Within merge gap — extend the moment
                current.end = h.end;
                current.windowCount++;
                current.avgScore += h.totalScore;
                if (h.totalScore > current.peakScore) {
                    current.peakScore = h.totalScore;
                    current.category = h.category;
                }
                current.reasons.push(...h.reasons);
            } else {
                // Gap too large — save current, start new
                current.avgScore /= current.windowCount;
                current.reasons = [...new Set(current.reasons)];
                rawMoments.push(current);
                current = {
                    start: h.start,
                    end: h.end,
                    peakScore: h.totalScore,
                    avgScore: h.totalScore,
                    windowCount: 1,
                    reasons: [...h.reasons],
                    category: h.category
                };
            }
        }
        if (current) {
            current.avgScore /= current.windowCount;
            current.reasons = [...new Set(current.reasons)];
            rawMoments.push(current);
        }

        console.log(`[Analyzer] Grouped into ${rawMoments.length} raw moments (mergeGap=${mergeGap}s)`);

        // Step 3: Boost score for moments with more windows (longer = better)
        for (const m of rawMoments) {
            // Moments spanning more windows get a bonus
            const durationBonus = Math.min(1.5, m.windowCount * 0.15);
            m.peakScore *= (1 + durationBonus);
        }

        // Attach transcript text
        for (const m of rawMoments) {
            const relevant = segments.filter(s => s.start < m.end && s.end > m.start);
            m.text = relevant.map(s => s.text).join(' ').trim();
        }

        return rawMoments;
    }

    rankAndFilter(moments, duration) {
        const filtered = moments
            .map(m => {
                // Add only padding — don't force expand to a fixed duration
                // The clip duration should match what the detector actually found
                m.start = Math.max(0, m.start - config.CLIP_PADDING_BEFORE);
                m.end = Math.min(duration, m.end + config.CLIP_PADDING_AFTER);

                let d = m.end - m.start;

                // Only cap if it exceeds platform max (90s for TikTok/Shorts)
                if (d > config.MAX_CLIP_DURATION) {
                    // Keep the highest-scoring center portion
                    const center = (m.start + m.end) / 2;
                    m.start = Math.max(0, center - config.MAX_CLIP_DURATION / 2);
                    m.end = Math.min(duration, m.start + config.MAX_CLIP_DURATION);
                }

                return {
                    start: Math.round(m.start * 100) / 100,
                    end: Math.round(m.end * 100) / 100,
                    duration: Math.round((m.end - m.start) * 100) / 100,
                    score: Math.round(m.peakScore * 10) / 10,
                    reason: this.formatReasons(m.reasons),
                    category: m.category,
                    text: m.text || ''
                };
            })
            .filter(m => m.duration >= config.MIN_CLIP_DURATION) // Only discard if truly tiny (< 5s)
            .sort((a, b) => b.score - a.score)
            .slice(0, config.MAX_CLIPS);

        // Normalize scores 1-10
        if (filtered.length > 0) {
            const maxS = filtered[0].score;
            const minS = filtered[filtered.length - 1].score;
            const range = maxS - minS || 1;
            for (const c of filtered) {
                c.score = Math.round(((c.score - minS) / range * 7 + 3) * 10) / 10;
            }
        }

        console.log(`[Analyzer] Clips after filter: ${filtered.map(c => `${c.duration}s`).join(', ')}`);
        return filtered;
    }

    formatReasons(reasons) {
        const map = {
            'high_energy': '🔊 Energetik',
            'visual_action': '🎬 Aksi visual',
            'fast_speech': '🗣️ Bicara cepat',
            'dramatic_pause': '⏸️ Pause dramatis',
            'hook_phrase': '🪝 Hook kuat',
            'emotional': '😱 Emosional',
            'peak_moment': '📌 Peak moment',
        };
        return [...new Set(reasons)].map(r => map[r] || r).join(' · ');
    }
}

module.exports = new Analyzer();

