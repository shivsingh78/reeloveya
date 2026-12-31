"""Local speech-to-text for the video editor. Uses an already-downloaded Faster-Whisper model only."""
import json, os, sys, wave
import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.vad import VadOptions, get_speech_timestamps
from decode import CHUNK_SECONDS, decode

wav, model_name, threads = sys.argv[1], sys.argv[2], int(sys.argv[3])
with wave.open(wav) as w:  # 16 kHz mono PCM written by the app
    audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads, local_files_only=True)
english_only = model_name.endswith(".en")
chunks = get_speech_timestamps(audio, VadOptions(max_speech_duration_s=float(os.environ.get("ASR_CHUNK_SECONDS") or CHUNK_SECONDS), min_silence_duration_ms=100, speech_pad_ms=100))
# Decided once from all the speech: a short chunk on its own is easily taken for the wrong language.
# Optional, for benchmarking: a fixed language and a spelling prompt.
language = "en" if english_only else (sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else None)
prompt = sys.argv[5] if len(sys.argv) > 5 else None
if language is None and chunks:
    language = model.detect_language(np.concatenate([audio[c["start"]:c["end"]] for c in chunks]))[0]

out, unheard = [], 0
for c in chunks:
    offset = c["start"] / 16000
    segments, failed = decode(lambda a, **extra: model.transcribe(
        a, language=language, word_timestamps=True, beam_size=1 if english_only else 5,
        temperature=0.0, condition_on_previous_text=False, initial_prompt=prompt, **extra)[0], audio[c["start"]:c["end"]])
    unheard += failed
    out += [{"start": offset + s.start, "end": offset + s.end, "text": s.text.strip(),
             "words": [{"start": offset + w.start, "end": offset + w.end, "word": w.word.strip(), "p": round(w.probability, 2)} for w in (s.words or [])]}
            for s in segments]
print(f"language={language} chunks={len(chunks)} unheard={unheard}", file=sys.stderr)
print(json.dumps(out))
