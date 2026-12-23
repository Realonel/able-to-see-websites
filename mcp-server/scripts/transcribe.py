#!/usr/bin/env python3
"""Transcribe a video or audio file with word-level timestamps using faster-whisper."""
import argparse
import json
import sys


def main():
    ap = argparse.ArgumentParser(description="Transcribe a clip with word timestamps (faster-whisper).")
    ap.add_argument("input")
    ap.add_argument("--model", default="base", help="tiny, base, small, medium, large-v3 (default: base)")
    ap.add_argument("--language", default=None, help="ISO language code, e.g. en")
    ap.add_argument("--compute-type", default="int8")
    ap.add_argument("--device", default="cpu")
    args = ap.parse_args()

    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # pragma: no cover
        sys.stderr.write(f"faster-whisper is not installed: {exc}\n")
        return 2

    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type)
    segments, info = model.transcribe(
        args.input,
        language=args.language,
        word_timestamps=True,
        vad_filter=True,
        beam_size=5,
    )

    words = []
    segs = []
    for seg in segments:
        text = (seg.text or "").strip()
        if text:
            segs.append({"start": round(seg.start, 3), "end": round(seg.end, 3), "text": text})
        for w in seg.words or []:
            wt = (w.word or "").strip()
            if wt:
                words.append({"start": round(w.start, 3), "end": round(w.end, 3), "text": wt})

    out = {
        "language": getattr(info, "language", None),
        "language_probability": round(float(getattr(info, "language_probability", 0) or 0), 3),
        "text": " ".join(s["text"] for s in segs).strip(),
        "segments": segs,
        "words": words,
    }
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
