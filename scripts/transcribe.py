"""
Fast transcriber using faster-whisper (CTranslate2)
Supports chunked processing for very long videos (8+ hours)
"""
import sys
import json
import os
import subprocess
import math
import time

CHUNK_DURATION = 600  # 10 minutes per chunk

def get_audio_duration(audio_path):
    """Get audio duration using ffprobe"""
    try:
        result = subprocess.run([
            'ffprobe', '-v', 'quiet', '-show_entries', 'format=duration',
            '-of', 'csv=p=0', audio_path
        ], capture_output=True, text=True, timeout=10)
        return float(result.stdout.strip())
    except:
        return 0

def split_audio(audio_path, output_dir, chunk_duration=CHUNK_DURATION):
    """Split audio into chunks using FFmpeg (fast, no re-encoding for WAV)"""
    duration = get_audio_duration(audio_path)
    if duration <= 0:
        return [audio_path], duration
    
    num_chunks = math.ceil(duration / chunk_duration)
    
    if num_chunks <= 1:
        return [audio_path], duration
    
    print(f"[Transcriber] Splitting {duration:.0f}s audio into {num_chunks} chunks of {chunk_duration}s each", file=sys.stderr)
    
    chunk_paths = []
    for i in range(num_chunks):
        start = i * chunk_duration
        chunk_path = os.path.join(output_dir, f"audio_chunk_{i:04d}.wav")
        
        subprocess.run([
            'ffmpeg', '-y', '-ss', str(start), '-t', str(chunk_duration),
            '-i', audio_path,
            '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1',
            chunk_path
        ], capture_output=True, timeout=30)
        
        if os.path.exists(chunk_path) and os.path.getsize(chunk_path) > 1000:
            chunk_paths.append(chunk_path)
            print(f"[Transcriber] Chunk {i+1}/{num_chunks} split OK", file=sys.stderr)
    
    return chunk_paths, duration

def transcribe_chunk(model, audio_path, time_offset=0, language=None):
    """Transcribe a single audio chunk"""
    kwargs = {
        "word_timestamps": True,
        "vad_filter": True,
        "vad_parameters": {"min_silence_duration_ms": 500},
    }
    if language and language != "auto":
        kwargs["language"] = language
    
    segments_iter, info = model.transcribe(audio_path, **kwargs)
    
    segments = []
    for seg in segments_iter:
        words = []
        if seg.words:
            for w in seg.words:
                words.append({
                    "word": w.word.strip(),
                    "start": round(w.start + time_offset, 3),
                    "end": round(w.end + time_offset, 3)
                })
        
        segments.append({
            "start": round(seg.start + time_offset, 3),
            "end": round(seg.end + time_offset, 3),
            "text": seg.text.strip(),
            "words": words
        })
    
    return segments, info.language

def transcribe(audio_path, output_dir, model_size="base", language=None):
    from faster_whisper import WhisperModel
    
    start_time = time.time()
    
    # Load model (cached after first load)
    print(f"[Transcriber] Loading faster-whisper model '{model_size}' (int8)...", file=sys.stderr)
    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    print(f"[Transcriber] Model loaded in {time.time() - start_time:.1f}s", file=sys.stderr)
    
    # Check if we need chunking
    duration = get_audio_duration(audio_path)
    
    all_segments = []
    detected_language = language or "unknown"
    
    if duration > CHUNK_DURATION * 1.5:  # > 15 min, use chunking
        chunk_paths, total_dur = split_audio(audio_path, output_dir)
        print(f"[Transcriber] Processing {len(chunk_paths)} chunks...", file=sys.stderr)
        
        for i, chunk_path in enumerate(chunk_paths):
            chunk_start = time.time()
            time_offset = i * CHUNK_DURATION
            
            print(f"[Transcriber] Transcribing chunk {i+1}/{len(chunk_paths)} (offset: {time_offset}s)...", file=sys.stderr)
            
            chunk_segments, lang = transcribe_chunk(model, chunk_path, time_offset, language)
            all_segments.extend(chunk_segments)
            
            if lang and detected_language == "unknown":
                detected_language = lang
            
            elapsed = time.time() - chunk_start
            print(f"[Transcriber] Chunk {i+1}/{len(chunk_paths)} done: {len(chunk_segments)} segments in {elapsed:.1f}s", file=sys.stderr)
            
            # Progress update for Node.js to parse
            progress = (i + 1) / len(chunk_paths) * 100
            print(f"PROGRESS:{progress:.0f}", file=sys.stderr)
            
            # Clean up chunk file to save disk space
            try:
                if chunk_path != audio_path:
                    os.remove(chunk_path)
            except:
                pass
    else:
        # Short video - process directly
        print(f"[Transcriber] Short audio ({duration:.0f}s), processing directly...", file=sys.stderr)
        all_segments, detected_language = transcribe_chunk(model, audio_path, 0, language)
        print(f"PROGRESS:100", file=sys.stderr)
    
    full_text = " ".join(s["text"] for s in all_segments)
    
    result = {
        "text": full_text,
        "language": detected_language or "unknown",
        "segments": all_segments,
        "duration": duration,
        "chunk_count": max(1, math.ceil(duration / CHUNK_DURATION)) if duration > CHUNK_DURATION * 1.5 else 1
    }
    
    # Save to file
    output_path = os.path.join(output_dir, "transcript.json")
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    
    total_time = time.time() - start_time
    print(f"[Transcriber] Complete! {len(all_segments)} segments, {duration:.0f}s audio in {total_time:.0f}s ({duration/total_time:.1f}x realtime)", file=sys.stderr)
    
    # Output JSON to stdout
    print(json.dumps(result, ensure_ascii=False))

if __name__ == "__main__":
    audio = sys.argv[1]
    outdir = sys.argv[2]
    model = sys.argv[3] if len(sys.argv) > 3 else "base"
    lang = sys.argv[4] if len(sys.argv) > 4 else None
    
    transcribe(audio, outdir, model, lang)
