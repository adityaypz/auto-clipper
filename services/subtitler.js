const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../config');

/**
 * Subtitle generator with large, visible templates
 * PlayRes: 1080x1920 for vertical, fonts sized accordingly
 */
class Subtitler {
    constructor() {
        this.templates = {
            bold_impact: {
                name: 'Bold Impact',
                description: 'Putih jumbo, outline hitam tebal — MrBeast style',
                preview: '🅱️',
                style: this.buildASSStyle({
                    fontName: 'Arial Black',
                    fontSize: 72,
                    primaryColor: '&H00FFFFFF',
                    outlineColor: '&H00000000',
                    outline: 6,
                    shadow: 3,
                    bold: -1,
                    alignment: 2,
                    marginV: 120,
                    spacing: 2
                })
            },
            neon_glow: {
                name: 'Neon Glow',
                description: 'Hijau neon dengan efek glow kuat',
                preview: '💡',
                style: this.buildASSStyle({
                    fontName: 'Arial Black',
                    fontSize: 68,
                    primaryColor: '&H0000FF00', // Green
                    secondaryColor: '&H00FF00FF',
                    outlineColor: '&H00003300',
                    outline: 5,
                    shadow: 8,
                    shadowColor: '&H6000FF00',
                    bold: -1,
                    alignment: 2,
                    marginV: 120
                })
            },
            karaoke_pop: {
                name: 'Karaoke Pop',
                description: 'Word-by-word highlight animasi per kata',
                preview: '🎤',
                style: this.buildASSStyle({
                    fontName: 'Arial Black',
                    fontSize: 70,
                    primaryColor: '&H0000FFFF', // Yellow
                    secondaryColor: '&H000000FF', // Red highlight
                    outlineColor: '&H00000000',
                    outline: 5,
                    shadow: 2,
                    bold: -1,
                    alignment: 2,
                    marginV: 120
                }),
                useKaraoke: true
            },
            minimal_clean: {
                name: 'Minimal Clean',
                description: 'Clean white, semi-transparan background',
                preview: '✨',
                style: this.buildASSStyle({
                    fontName: 'Segoe UI',
                    fontSize: 52,
                    primaryColor: '&H00FFFFFF',
                    outlineColor: '&H80000000',
                    backColor: '&H80000000',
                    outline: 0,
                    shadow: 0,
                    bold: 0,
                    borderStyle: 3, // Opaque box
                    alignment: 2,
                    marginV: 100
                })
            },
            street_urban: {
                name: 'Street / Urban',
                description: 'ALL CAPS jumbo, kuning tebal — gaming style',
                preview: '🔥',
                style: this.buildASSStyle({
                    fontName: 'Impact',
                    fontSize: 80,
                    primaryColor: '&H0000FFFF', // Yellow
                    outlineColor: '&H000000BB', // Dark red
                    outline: 6,
                    shadow: 4,
                    bold: -1,
                    alignment: 2,
                    marginV: 130,
                    spacing: 3
                }),
                uppercase: true
            },
            gradient_wave: {
                name: 'Gradient Wave',
                description: 'Warna premium gradient + shadow dalam',
                preview: '🌊',
                style: this.buildASSStyle({
                    fontName: 'Arial Black',
                    fontSize: 66,
                    primaryColor: '&H00FFA500', // Orange-ish
                    secondaryColor: '&H00FF00FF',
                    outlineColor: '&H00220022',
                    outline: 5,
                    shadow: 6,
                    bold: -1,
                    alignment: 2,
                    marginV: 120
                })
            }
        };
    }

    getTemplates() {
        return Object.entries(this.templates).map(([id, t]) => ({
            id,
            name: t.name,
            description: t.description,
            preview: t.preview
        }));
    }

    buildASSStyle(opts) {
        const o = Object.assign({
            fontName: 'Arial',
            fontSize: 60,
            primaryColor: '&H00FFFFFF',
            secondaryColor: '&H000000FF',
            outlineColor: '&H00000000',
            backColor: '&H00000000',
            bold: 0,
            italic: 0,
            underline: 0,
            strikeout: 0,
            scaleX: 100,
            scaleY: 100,
            spacing: 0,
            angle: 0,
            borderStyle: 1,
            outline: 4,
            shadow: 2,
            alignment: 2,
            marginL: 40,
            marginR: 40,
            marginV: 120,
            encoding: 1
        }, opts);

        return `Style: Default,${o.fontName},${o.fontSize},${o.primaryColor},${o.secondaryColor},${o.outlineColor},${o.backColor},${o.bold},${o.italic},${o.underline},${o.strikeout},${o.scaleX},${o.scaleY},${o.spacing},${o.angle},${o.borderStyle},${o.outline},${o.shadow},${o.alignment},${o.marginL},${o.marginR},${o.marginV},${o.encoding}`;
    }

    /**
     * Generate ASS subtitle file — shows 1-3 words at a time for readability
     */
    async generateASS(segments, clipStart, clipEnd, templateId, outputPath) {
        const template = this.templates[templateId] || this.templates.bold_impact;

        const clipSegs = segments.filter(s => s.end > clipStart && s.start < clipEnd);

        let assContent = `[Script Info]\r
Title: Auto Clipper Subtitles\r
ScriptType: v4.00+\r
WrapStyle: 0\r
ScaledBorderAndShadow: yes\r
YCbCr Matrix: TV.601\r
PlayResX: 1080\r
PlayResY: 1920\r
\r
[V4+ Styles]\r
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\r
${template.style}\r
\r
[Events]\r
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r
`;

        for (const seg of clipSegs) {
            if (seg.words && seg.words.length > 0) {
                // Show 2-4 words at a time for big readable text
                const wordsPerGroup = template.useKaraoke ? seg.words.length : 3;

                for (let i = 0; i < seg.words.length; i += wordsPerGroup) {
                    const group = seg.words.slice(i, i + wordsPerGroup);
                    const groupStart = Math.max(0, group[0].start - clipStart);
                    const groupEnd = Math.max(0, group[group.length - 1].end - clipStart);

                    let text = group.map(w => w.word).join(' ');
                    if (template.uppercase) text = text.toUpperCase();

                    if (template.useKaraoke) {
                        let karaokeText = '';
                        for (const word of group) {
                            const dur = Math.round((word.end - word.start) * 100);
                            karaokeText += `{\\kf${dur}}${template.uppercase ? word.word.toUpperCase() : word.word} `;
                        }
                        text = karaokeText.trim();
                    }

                    assContent += `Dialogue: 0,${this.formatASSTime(groupStart)},${this.formatASSTime(groupEnd)},Default,,0,0,0,,${text}\r\n`;
                }
            } else {
                // No word-level timestamps, show full segment
                const adjStart = Math.max(0, seg.start - clipStart);
                const adjEnd = Math.max(0, seg.end - clipStart);
                let text = seg.text;
                if (template.uppercase) text = text.toUpperCase();

                // Split long text into chunks of ~5 words
                const words = text.split(' ');
                if (words.length > 5) {
                    const segDur = adjEnd - adjStart;
                    const chunkSize = 4;
                    const chunksCount = Math.ceil(words.length / chunkSize);
                    const chunkDur = segDur / chunksCount;

                    for (let i = 0; i < chunksCount; i++) {
                        const chunk = words.slice(i * chunkSize, (i + 1) * chunkSize).join(' ');
                        const cStart = adjStart + i * chunkDur;
                        const cEnd = adjStart + (i + 1) * chunkDur;
                        assContent += `Dialogue: 0,${this.formatASSTime(cStart)},${this.formatASSTime(cEnd)},Default,,0,0,0,,${chunk}\r\n`;
                    }
                } else {
                    assContent += `Dialogue: 0,${this.formatASSTime(adjStart)},${this.formatASSTime(adjEnd)},Default,,0,0,0,,${text}\r\n`;
                }
            }
        }

        await fs.promises.writeFile(outputPath, assContent, 'utf-8');
        return outputPath;
    }

    async burnSubtitles(videoPath, assPath, outputPath) {
        return new Promise((resolve, reject) => {
            const normalizedAssPath = assPath
                .replace(/\\/g, '/')
                .replace(/:/g, '\\:');

            execFile('ffmpeg', [
                '-i', videoPath,
                '-vf', `ass='${normalizedAssPath}'`,
                '-c:v', 'libx264',
                '-preset', 'fast',
                '-crf', '23',
                '-c:a', 'copy',
                '-y',
                outputPath
            ], { maxBuffer: 10 * 1024 * 1024, timeout: 300000 }, (err) => {
                if (err) return reject(new Error(`Subtitle burn failed: ${err.message}`));
                console.log(`[Subtitler] Burned: ${outputPath}`);
                resolve(outputPath);
            });
        });
    }

    formatASSTime(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = Math.floor(seconds % 60);
        const cs = Math.round((seconds % 1) * 100);
        return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    }
}

module.exports = new Subtitler();
