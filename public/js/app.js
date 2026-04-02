/**
 * Auto Clipper — Frontend Application
 */
(function () {
    'use strict';

    // ---- State ----
    let currentJobId = null;
    let eventSource = null;
    let selectedFormat = 'vertical';
    let selectedTemplate = 'bold_impact';
    const stepOrder = ['downloading', 'transcribing', 'analyzing', 'clipping', 'subtitling'];
    let completedSteps = new Set();

    // ---- DOM Elements ----
    const urlInput = document.getElementById('url-input');
    const clearBtn = document.getElementById('clear-btn');
    const processBtn = document.getElementById('process-btn');
    const formatPills = document.getElementById('format-pills');
    const templatePills = document.getElementById('template-pills');

    const sectionHero = document.getElementById('section-hero');
    const sectionProcessing = document.getElementById('section-processing');
    const sectionResults = document.getElementById('section-results');

    const videoTitle = document.getElementById('video-title');
    const overallBar = document.getElementById('overall-bar');
    const clipsCount = document.getElementById('clips-count');
    const clipsGrid = document.getElementById('clips-grid');

    const restyleSelect = document.getElementById('restyle-select');
    const restyleBtn = document.getElementById('restyle-btn');
    const newVideoBtn = document.getElementById('new-video-btn');

    const errorToast = document.getElementById('error-toast');
    const errorMessage = document.getElementById('error-message');
    const errorClose = document.getElementById('error-close');

    // ---- URL Input Handling ----
    urlInput.addEventListener('input', () => {
        const hasValue = urlInput.value.trim().length > 0;
        clearBtn.style.display = hasValue ? 'flex' : 'none';
        processBtn.disabled = !hasValue;
    });

    clearBtn.addEventListener('click', () => {
        urlInput.value = '';
        clearBtn.style.display = 'none';
        processBtn.disabled = true;
        urlInput.focus();
    });

    // ---- Pill Selection ----
    function setupPills(container, callback) {
        container.addEventListener('click', (e) => {
            const pill = e.target.closest('.pill');
            if (!pill) return;
            container.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
            pill.classList.add('active');
            callback(pill.dataset.value);
        });
    }

    setupPills(formatPills, (val) => { selectedFormat = val; });
    setupPills(templatePills, (val) => { selectedTemplate = val; });

    // ---- Process Button ----
    processBtn.addEventListener('click', () => {
        const url = urlInput.value.trim();
        if (!url) return;
        startProcessing(url);
    });

    // Allow Enter key
    urlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !processBtn.disabled) {
            processBtn.click();
        }
    });

    // ---- Start Processing ----
    async function startProcessing(url) {
        try {
            // Update UI
            processBtn.querySelector('.btn-text').style.display = 'none';
            processBtn.querySelector('.btn-loader').style.display = 'inline-block';
            processBtn.disabled = true;

            // Reset processing section
            resetProcessingUI();
            sectionHero.style.display = 'block';
            sectionProcessing.style.display = 'block';
            sectionResults.style.display = 'none';

            // Scroll to processing
            sectionProcessing.scrollIntoView({ behavior: 'smooth', block: 'start' });

            // Call API
            const res = await fetch('/api/process', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    url,
                    format: selectedFormat,
                    subtitleTemplate: selectedTemplate
                })
            });

            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to start processing');

            currentJobId = data.jobId;

            // Connect to SSE
            connectSSE(data.jobId);

        } catch (err) {
            showError(err.message);
            resetButton();
        }
    }

    // ---- SSE Connection ----
    function connectSSE(jobId) {
        if (eventSource) eventSource.close();

        eventSource = new EventSource(`/api/events/${jobId}`);

        eventSource.onmessage = (event) => {
            const data = JSON.parse(event.data);
            handleProgress(data);
        };

        eventSource.onerror = () => {
            // Try polling as fallback
            eventSource.close();
            pollStatus(jobId);
        };
    }

    // ---- Polling Fallback ----
    async function pollStatus(jobId) {
        const interval = setInterval(async () => {
            try {
                const res = await fetch(`/api/jobs/${jobId}`);
                const data = await res.json();
                handleProgress(data);

                if (data.status === 'done' || data.status === 'error') {
                    clearInterval(interval);
                }
            } catch {
                clearInterval(interval);
            }
        }, 2000);
    }

    // ---- Handle Progress Updates ----
    function handleProgress(data) {
        if (data.videoTitle) {
            videoTitle.textContent = data.videoTitle;
        }

        if (data.step) {
            updatePipelineStep(data.step, data.progress || 0);
        }

        if (data.status === 'done') {
            onProcessingComplete(data);
        } else if (data.status === 'error') {
            showError(data.error || 'Processing failed');
            resetButton();
        }
    }

    // ---- Update Pipeline Steps ----
    function updatePipelineStep(currentStep, progress) {
        const currentIdx = stepOrder.indexOf(currentStep);

        // Mark previous steps as done
        for (let i = 0; i < currentIdx; i++) {
            completedSteps.add(stepOrder[i]);
        }

        stepOrder.forEach((step, idx) => {
            const el = document.querySelector(`.pipeline-step[data-step="${step}"]`);
            if (!el) return;

            const bar = el.querySelector('.step-bar');
            const status = el.querySelector('.step-status');

            if (completedSteps.has(step)) {
                el.classList.add('done');
                el.classList.remove('active');
                bar.style.width = '100%';
                status.textContent = '✅';
            } else if (step === currentStep) {
                el.classList.add('active');
                el.classList.remove('done');
                bar.style.width = progress + '%';
                status.textContent = '⚡';
            } else {
                el.classList.remove('active', 'done');
                bar.style.width = '0%';
                status.textContent = '⏳';
            }
        });

        // Compute overall progress
        const totalSteps = stepOrder.length;
        const doneCount = completedSteps.size;
        const currentPct = (progress || 0) / 100;
        const overall = ((doneCount + currentPct) / totalSteps) * 100;
        overallBar.style.width = Math.round(overall) + '%';
    }

    // ---- On Processing Complete ----
    async function onProcessingComplete(data) {
        // Mark all steps done
        stepOrder.forEach(s => completedSteps.add(s));
        updatePipelineStep('subtitling', 100);
        overallBar.style.width = '100%';

        if (eventSource) eventSource.close();

        // Load clips
        try {
            const res = await fetch(`/api/jobs/${currentJobId}/clips`);
            const clips = await res.json();
            renderClips(clips);
        } catch (err) {
            showError('Failed to load clips: ' + err.message);
        }

        resetButton();
    }

    // ---- Render Clips ----
    function renderClips(clips) {
        clipsCount.textContent = clips.length;

        if (clips.length === 0) {
            clipsGrid.innerHTML = `
        <div class="clip-card" style="padding: 40px; text-align: center; grid-column: 1/-1;">
          <p style="font-size: 40px; margin-bottom: 12px;">🤷</p>
          <p style="color: var(--text-secondary);">Tidak ditemukan momen viral dari video ini.</p>
          <p style="color: var(--text-muted); font-size: 13px; margin-top: 8px;">Coba video lain atau turunkan threshold di config.</p>
        </div>
      `;
            sectionResults.style.display = 'block';
            sectionResults.classList.add('fade-in');
            sectionResults.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        clipsGrid.innerHTML = '';

        clips.forEach((clip, idx) => {
            const card = document.createElement('div');
            card.className = 'clip-card fade-in';
            card.style.animationDelay = (idx * 0.1) + 's';

            const scoreClass = clip.moment.score >= 7 ? 'high' : clip.moment.score >= 5 ? 'medium' : 'low';
            const timeStr = formatTime(clip.moment.start) + ' → ' + formatTime(clip.moment.end);

            const categoryLabels = {
                excitement: '🔥 Excitement',
                punchline: '🎯 Punchline',
                action: '🎬 Action',
                engaging: '💬 Engaging',
                general: '📌 General'
            };

            card.innerHTML = `
        <div class="clip-video-wrapper">
          <video
            src="${clip.previewUrl}"
            preload="metadata"
            playsinline
            muted
          ></video>
          <div class="clip-score ${scoreClass}">⭐ ${clip.moment.score}</div>
          <div class="clip-category">${categoryLabels[clip.moment.category] || clip.moment.category}</div>
        </div>
        <div class="clip-info">
          <div class="clip-time">⏱️ ${timeStr}   ·   ${clip.moment.duration}s</div>
          <div class="clip-reason">${clip.moment.reason || ''}</div>
          <div class="clip-text">"${clip.moment.text || ''}"</div>
          <div class="clip-actions">
            <button class="clip-btn clip-btn-play" data-idx="${clip.index}">▶ Play</button>
            <a href="${clip.downloadUrl}" class="clip-btn clip-btn-download" download>⬇ Download</a>
          </div>
        </div>
      `;

            // Play/pause toggle
            const video = card.querySelector('video');
            const playBtn = card.querySelector('.clip-btn-play');

            playBtn.addEventListener('click', () => {
                if (video.paused) {
                    // Pause all other videos
                    document.querySelectorAll('.clip-card video').forEach(v => {
                        if (v !== video) { v.pause(); v.muted = true; }
                    });
                    video.muted = false;
                    video.play();
                    playBtn.textContent = '⏸ Pause';
                } else {
                    video.pause();
                    video.muted = true;
                    playBtn.textContent = '▶ Play';
                }
            });

            video.addEventListener('ended', () => {
                playBtn.textContent = '▶ Play';
                video.muted = true;
            });

            // Click on video to toggle play
            video.addEventListener('click', () => playBtn.click());

            clipsGrid.appendChild(card);
        });

        sectionResults.style.display = 'block';
        sectionResults.classList.add('fade-in');
        sectionResults.scrollIntoView({ behavior: 'smooth' });
    }

    // ---- Re-Style Subtitles ----
    restyleBtn.addEventListener('click', async () => {
        if (!currentJobId) return;

        const template = restyleSelect.value;
        restyleBtn.disabled = true;
        restyleBtn.textContent = '⏳ Applying...';

        try {
            const res = await fetch(`/api/jobs/${currentJobId}/resubtitle`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ template })
            });

            if (!res.ok) throw new Error('Re-subtitle failed');

            // Reload clips
            const clipRes = await fetch(`/api/jobs/${currentJobId}/clips`);
            const clips = await clipRes.json();
            renderClips(clips);
        } catch (err) {
            showError(err.message);
        } finally {
            restyleBtn.disabled = false;
            restyleBtn.textContent = 'Apply';
        }
    });

    // ---- New Video ----
    newVideoBtn.addEventListener('click', () => {
        sectionResults.style.display = 'none';
        sectionProcessing.style.display = 'none';
        sectionHero.scrollIntoView({ behavior: 'smooth' });
        urlInput.value = '';
        urlInput.focus();
        processBtn.disabled = true;
        clearBtn.style.display = 'none';
        currentJobId = null;
        if (eventSource) eventSource.close();
    });

    // ---- Error Handling ----
    function showError(msg) {
        errorMessage.textContent = msg;
        errorToast.style.display = 'flex';
        setTimeout(() => {
            errorToast.style.display = 'none';
        }, 8000);
    }

    errorClose.addEventListener('click', () => {
        errorToast.style.display = 'none';
    });

    // ---- Helpers ----
    function resetButton() {
        processBtn.querySelector('.btn-text').style.display = 'inline';
        processBtn.querySelector('.btn-loader').style.display = 'none';
        processBtn.disabled = urlInput.value.trim().length === 0;
    }

    function resetProcessingUI() {
        completedSteps = new Set();
        document.querySelectorAll('.pipeline-step').forEach(el => {
            el.classList.remove('active', 'done');
            el.querySelector('.step-bar').style.width = '0%';
            el.querySelector('.step-status').textContent = '⏳';
        });
        overallBar.style.width = '0%';
        videoTitle.textContent = 'Processing video...';
        clipsGrid.innerHTML = '';
    }

    function formatTime(seconds) {
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return m + ':' + String(s).padStart(2, '0');
    }

})();
