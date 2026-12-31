"""How one chunk of speech is decoded. No model or audio libraries here, so it can be tested on its own."""
import re

CHUNK_SECONDS = 10  # Whisper's own 30 s window lets a small model fall into a repetition loop on mixed Hindi and English.


def looped(segments):
    """True when the decoder repeated itself, or was too unsure for the words to be captions."""
    text = " ".join(s.text for s in segments).strip()
    if not text:
        return False
    words = text.split()
    if len(words) >= 12 and len(set(words)) < len(words) * 0.35:
        return True
    return bool(re.search(r"(\S+)(\s+\1){3,}|(.)\3{7,}|(\S{2,6}?)\4{4,}", text)) or min(s.avg_logprob for s in segments) < -1.0


def decode(run, audio):
    """A plain pass first, because blocking repeats also removes words really said twice.
    Returns nothing when both passes fail: no caption is better than an invented one."""
    for extra in ({}, {"no_repeat_ngram_size": 3}):
        segments = list(run(audio, **extra))
        if not looped(segments):
            return segments, False
    return [], True
