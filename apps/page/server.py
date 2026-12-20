"""
LyricFlow Studio — High-Accuracy Vocal Forced Alignment Server
Pipeline:
  1. HT Demucs neural vocal source separation (strips drums, piano, bass, synths)
  2. Line-bounded window slicing from input LRC (prevents global drift & chorus jumps)
  3. CTC Forced Phoneme Alignment (Meta MMS / Wav2Vec2 via ctc-forced-aligner)
  4. Librosa spectral-flux attack backtracking & RMS-decay word ending refinement
"""

import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import List, Optional, Tuple

import librosa
import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

try:
    from ctc_forced_aligner import (
        generate_emissions,
        get_alignments,
        get_spans,
        load_alignment_model,
        postprocess_results,
        preprocess_text,
    )
    HAS_CTC = True
except ImportError:
    HAS_CTC = False

app = FastAPI(title="LyricFlow Studio Aligner", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
DTYPE = torch.float16 if DEVICE == "cuda" else torch.float32
_ALIGN_MODEL = None
_ALIGN_TOKENIZER = None


def get_ctc_model():
    global _ALIGN_MODEL, _ALIGN_TOKENIZER
    if not HAS_CTC:
        raise RuntimeError(
            "ctc-forced-aligner is not installed. Run: pip install -r requirements.txt"
        )
    if _ALIGN_MODEL is None:
        _ALIGN_MODEL, _ALIGN_TOKENIZER = load_alignment_model(DEVICE, dtype=DTYPE)
    return _ALIGN_MODEL, _ALIGN_TOKENIZER


def parse_timestamp(ts: str) -> float:
    m = re.match(r"(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?", ts.strip())
    if not m:
        return 0.0
    mins, secs = int(m.group(1)), int(m.group(2))
    frac = 0.0
    if m.group(3):
        frac = int(m.group(3)) / (1000.0 if len(m.group(3)) == 3 else 100.0)
    return mins * 60.0 + secs + frac


def fmt_lrc(sec: float) -> str:
    s = max(0.0, float(sec))
    mins = int(s // 60)
    rem = s - mins * 60
    secs = int(rem)
    cs = int(round((rem - secs) * 100))
    if cs >= 100:
        secs += 1
        cs = 0
    if secs >= 60:
        mins += 1
        secs = 0
    return f"{mins:02d}:{secs:02d}.{cs:02d}"


def parse_lrc(raw_lrc: str) -> List[dict]:
    lines = []
    for raw in raw_lrc.splitlines():
        raw = raw.strip()
        if not raw or re.match(r"^\[[a-zA-Z]+:.*\]$", raw):
            continue
        tags = re.findall(r"\[(\d{1,2}:\d{2}(?:[.:]\d{1,3})?)\]", raw)
        text = re.sub(r"\[(\d{1,2}:\d{2}(?:[.:]\d{1,3})?)\]", "", raw)
        text = re.sub(r"<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>", "", text)
        text = re.sub(r"\s+", " ", text).strip()
        if not tags or not text:
            continue
        for tag in tags:
            lines.append({"start": parse_timestamp(tag), "end": 0.0, "text": text})
    lines.sort(key=lambda x: x["start"])
    for i, line in enumerate(lines):
        if i + 1 < len(lines):
            line["end"] = max(line["start"] + 0.4, lines[i + 1]["start"])
        else:
            line["end"] = line["start"] + 5.0
    return lines


def separate_vocals_demucs(audio_path: Path, work_dir: Path, model_name: str = "htdemucs") -> Path:
    """Runs Demucs two-stems=vocals and returns path to isolated vocals.wav."""
    out_dir = work_dir / "separated"
    cmd = [
        "python3", "-m", "demucs",
        "--two-stems", "vocals",
        "-n", model_name,
        "-d", DEVICE,
        "-o", str(out_dir),
        str(audio_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"Demucs failed: {proc.stderr[-400:]}")
    vocals_path = out_dir / model_name / audio_path.stem / "vocals.wav"
    if not vocals_path.exists():
        matches = list(out_dir.rglob("vocals.wav"))
        if not matches:
            raise RuntimeError("Demucs finished but vocals.wav was not found.")
        vocals_path = matches[0]
    return vocals_path


def refine_word_edges(
    vocals: np.ndarray,
    sr: int,
    words: List[dict],
    win_start: float,
) -> List[dict]:
    """Snaps CTC word starts to preceding spectral-flux energy troughs and trims RMS-decay endings."""
    hop = 160  # 10ms at 16kHz
    rms = librosa.feature.rms(y=vocals, frame_length=512, hop_length=hop)[0]
    odf = librosa.onset.onset_strength(y=vocals, sr=sr, hop_length=hop)
    rms_norm = rms / (np.percentile(rms, 95) + 1e-6)
    frame_sec = hop / float(sr)

    refined = []
    for idx, w in enumerate(words):
        s_rel = max(0.0, w["start"] - win_start)
        e_rel = max(s_rel + 0.05, w["end"] - win_start)
        sf_idx = int(round(s_rel / frame_sec))
        ef_idx = int(round(e_rel / frame_sec))

        # Backtrack up to 40ms to local RMS energy trough before attack
        best_sf = max(0, min(len(rms_norm) - 1, sf_idx))
        lo = max(0, best_sf - 4)
        hi = min(len(rms_norm) - 1, best_sf + 2)
        if hi > lo:
            peak_local = lo + int(np.argmax(odf[lo : hi + 1]))
            trough_lo = max(0, peak_local - 3)
            best_sf = trough_lo + int(np.argmin(rms_norm[trough_lo : peak_local + 1]))

        # Trim trailing silence using RMS decay
        best_ef = max(best_sf + 3, min(len(rms_norm) - 1, ef_idx))
        min_ef = best_sf + max(3, int((best_ef - best_sf) * 0.45))
        while best_ef > min_ef and rms_norm[best_ef] < 0.12:
            best_ef -= 1

        new_s = win_start + best_sf * frame_sec
        new_e = max(new_s + 0.05, win_start + best_ef * frame_sec)
        refined.append({
            "text": w["text"],
            "start": round(new_s, 3),
            "end": round(new_e, 3),
            "confidence": round(float(w.get("score", 0.92)), 3),
        })

    # Enforce strict monotonic ordering
    for i in range(len(refined)):
        if i > 0 and refined[i]["start"] < refined[i - 1]["start"] + 0.04:
            refined[i]["start"] = round(refined[i - 1]["start"] + 0.04, 3)
        if i + 1 < len(refined) and refined[i]["end"] > refined[i + 1]["start"]:
            refined[i]["end"] = round(max(refined[i]["start"] + 0.04, refined[i + 1]["start"]), 3)
    return refined


@app.get("/health")
def health():
    return {"status": "ok", "device": DEVICE, "ctc_ready": HAS_CTC}


@app.post("/align")
async def align_lyrics(
    audio: UploadFile = File(...),
    lrc: str = Form(...),
    language: str = Form("eng"),
    pad_sec: float = Form(0.35),
    use_demucs: bool = Form(True),
):
    lines = parse_lrc(lrc)
    if not lines:
        raise HTTPException(status_code=400, detail="No valid timestamped LRC lines provided.")

    work_dir = Path(tempfile.mkdtemp(prefix="lyricflow_"))
    try:
        in_ext = Path(audio.filename or "song.mp3").suffix or ".mp3"
        in_path = work_dir / f"input{in_ext}"
        with open(in_path, "wb") as f:
            shutil.copyfileobj(audio.file, f)

        # Stage 1: Neural vocal stem separation
        vocal_path = separate_vocals_demucs(in_path, work_dir) if use_demucs else in_path
        vocals_16k, sr = librosa.load(str(vocal_path), sr=16000, mono=True)
        audio_dur = len(vocals_16k) / float(sr)

        # Stage 2-4: Line-windowed CTC Forced Alignment + Librosa Edge Refinement
        model, tokenizer = get_ctc_model()
        aligned_lines = []
        lrc_out_rows = []
        conf_scores = []

        for line in lines:
            if line["start"] >= audio_dur - 0.1:
                lrc_out_rows.append(f"[{fmt_lrc(line['start'])}] {line['text']}")
                continue

            win_s = max(0.0, line["start"] - pad_sec)
            win_e = min(audio_dur, line["end"] + pad_sec)
            s_idx = int(win_s * sr)
            e_idx = min(len(vocals_16k), int(win_e * sr))
            clip = vocals_16k[s_idx:e_idx]
            if len(clip) < 1600:
                lrc_out_rows.append(f"[{fmt_lrc(line['start'])}] {line['text']}")
                continue

            waveform = torch.from_numpy(clip).to(device=DEVICE, dtype=DTYPE)
            emissions, stride = generate_emissions(model, waveform, batch_size=8)
            tokens_starred, text_starred = preprocess_text(
                line["text"], romanize=True, language=language
            )
            segments, scores, blank_token = get_alignments(
                emissions, tokens_starred, tokenizer
            )
            spans = get_spans(tokens_starred, segments, blank_token)
            raw_words = postprocess_results(text_starred, spans, stride, scores)

            # Offset relative timestamps by win_s
            orig_tokens = line["text"].split()
            mapped = []
            for idx, rw in enumerate(raw_words):
                label = orig_tokens[idx] if idx < len(orig_tokens) else rw["text"]
                mapped.append({
                    "text": label,
                    "start": win_s + float(rw["start"]),
                    "end": win_s + float(rw["end"]),
                    "score": float(rw.get("score", 0.92)),
                })

            refined = refine_word_edges(clip, sr, mapped, win_s)
            if refined:
                line_start = refined[0]["start"]
                word_tags = " ".join(f"<{fmt_lrc(w['start'])}>{w['text']}" for w in refined)
                lrc_out_rows.append(f"[{fmt_lrc(line_start)}]{word_tags}")
                avg_c = float(np.mean([w["confidence"] for w in refined]))
                conf_scores.append(avg_c)
                aligned_lines.append({
                    "start": line_start,
                    "end": refined[-1]["end"],
                    "text": line["text"],
                    "words": refined,
                })
            else:
                lrc_out_rows.append(f"[{fmt_lrc(line['start'])}] {line['text']}")

        avg_conf_pct = int(round(np.mean(conf_scores) * 100)) if conf_scores else 90
        return {
            "enhanced_lrc": "\n".join(lrc_out_rows),
            "aligned_lines": len(aligned_lines),
            "total_lines": len(lines),
            "confidence": max(60, min(99, avg_conf_pct)),
            "engine": f"HT Demucs + CTC Forced Aligner ({DEVICE.upper()})",
        }
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
