"""Local speech-to-text for the video editor. Uses an already-downloaded Faster-Whisper model only."""
import json, os, sys, wave
import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.vad import VadOptions, get_speech_timestamps
from decode import CHUNK_SECONDS, attempts, choose, decode

wav, model_name, threads = sys.argv[1], sys.argv[2], int(sys.argv[3])
with wave.open(wav) as w:  # 16 kHz mono PCM written by the app
    audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads, local_files_only=True)
english_only = model_name.endswith(".en")
chunks = get_speech_timestamps(audio, VadOptions(max_speech_duration_s=float(os.environ.get("ASR_CHUNK_SECONDS") or CHUNK_SECONDS), min_silence_duration_ms=100, speech_pad_ms=100))
# Decided once from all the speech: a short chunk on its own is easily taken for the wrong language.
# Optional, for benchmarking: a fixed language and a spelling prompt.
asked = "en" if english_only else (sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else None)
prompt = sys.argv[5] if len(sys.argv) > 5 else None


def run(language):
    return lambda a, **extra: model.transcribe(
        a, language=language, word_timestamps=True, beam_size=1 if english_only else 5,
        temperature=0.0, condition_on_previous_text=False, initial_prompt=prompt, **extra)[0]


language, detected, others = asked, None, []
if asked is None and chunks:
    code, probability, every = model.detect_language(np.concatenate([audio[c["start"]:c["end"]] for c in chunks]))
    detected = {"code": code, "probability": round(probability, 2)}
    longest = sorted(chunks, key=lambda c: c["start"] - c["end"])[:2]
    language = choose(every, lambda lang: [s for c in longest for s in run(lang)(audio[c["start"]:c["end"]])])
    others = [lang for lang, p in every[:2] if p >= 0.15 and lang != language]


def heard(segments, offset, lo, hi):
    """Segments as stored, keeping only the words that belong to [lo, hi]: a retry with context hears its neighbours too."""
    out = []
    for s in segments:
        words = [{"start": offset + w.start, "end": offset + w.end, "word": w.word.strip(), "p": round(w.probability, 2)} for w in (s.words or [])]
        mine = [w for w in words if lo <= (w["start"] + w["end"]) / 2 < hi]
        if words and not mine:
            continue
        out.append({"start": mine[0]["start"] if mine else offset + s.start, "end": mine[-1]["end"] if mine else offset + s.end,
                    "text": " ".join(w["word"] for w in mine) if words else s.text.strip(), "words": mine, "logprob": round(s.avg_logprob, 2)})
    return out


out, gaps, retried = [], [], []
for c in chunks:
    lo, hi = c["start"] / 16000, c["end"] / 16000
    segments, failed = decode(run(language), audio[c["start"]:c["end"]])
    if not failed:
        out += heard(segments, lo, 0, len(audio))
        continue
    for how, lang, pieces in attempts(audio, c["start"], c["end"], language, others):
        got, bad = [], False
        for a, b in pieces:
            segments, bad = decode(run(lang), audio[a:b])
            if bad:
                break
            got += heard(segments, a / 16000, max(lo, a / 16000), min(hi, b / 16000))
        if not bad and got:
            out += got
            retried.append({"start": lo, "end": hi, "how": how, "language": lang})
            break
    else:
        gaps.append({"start": lo, "end": hi})
print(f"language={language} chunks={len(chunks)} unheard={len(gaps)}", file=sys.stderr)
print(json.dumps({"language": language, "detected": detected, "segments": out, "gaps": gaps, "retried": retried}))
