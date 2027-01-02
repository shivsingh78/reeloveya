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


def confidence(segments):
    """How sure the model was, weighted by how much each segment says."""
    said = [(s.avg_logprob, max(1, len(s.text.split()))) for s in segments]
    return sum(p * n for p, n in said) / sum(n for _, n in said) if said else float("-inf")


def choose(candidates, sample):
    """The language to decode in. `candidates` are (code, probability) from detection, best first. Detection alone took a
    Hindi recording for English and the model then translated it, so a second plausible language is tried on a sample and
    the one the model reads more surely wins."""
    likely = [code for code, p in candidates[:2] if p >= 0.15]
    if len(likely) < 2:
        return candidates[0][0]
    return max(likely, key=lambda code: confidence(sample(code)))


def quiet_point(audio, rate=16000):
    """The quietest fifth of a second in the middle third, so that halving a passage does not cut a word."""
    width, low, high = rate // 5, len(audio) // 3, 2 * len(audio) // 3
    starts = range(low, max(low + 1, high - width), width // 2)
    return min(starts, key=lambda i: sum(abs(float(x)) for x in audio[i:i + width:8])) + width // 2


def attempts(audio, start, end, language, others, rate=16000):
    """Other ways to hear one passage that failed: with a second of what surrounds it, in two halves, and, when the
    language was not chosen by the person, in another one. Each is (how, language, [(first sample, last sample)])."""
    wide = (max(0, start - rate), min(len(audio), end + rate))
    yield "with context", language, [wide]
    if end - start >= 3 * rate:
        middle = start + quiet_point(audio[start:end], rate)
        yield "in halves", language, [(start, middle), (middle, end)]
    for other in others:
        yield f"as {other}", other, [(start, end)]
