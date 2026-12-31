"""Compares local speech models on one recording against a reference transcript. Uses downloaded models only.

    python scripts/asr-bench.py speech.wav reference.json model[:language[:prompt]] ...

reference.json: [[start, end, "text"], ...] in seconds of the recording. Words heard outside these ranges are
ignored. Hindi may be written in either script, so the error rate compares consonant skeletons: it measures
whether the right sounds were heard, not the spelling."""
import json, os, re, resource, subprocess, sys, time

# Devanagari consonants to the Latin letter a Hinglish writer would use, aspiration ignored.
DEV = dict(zip("कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह", "kkggncCjjntTddntTddnpfbbmyrlvsssh".replace("T", "t").replace("C", "c")))
DEV.update({"क़": "k", "ख़": "k", "ग़": "g", "ज़": "j", "ड़": "d", "ढ़": "d", "फ़": "f", "ं": "n", "ँ": "n"})


def skeleton(text):
    s = "".join(DEV.get(ch, ch) for ch in text.lower())
    s = re.sub(r"[^a-z0-9]", "", s)
    s = s.replace("ph", "f").replace("w", "v").replace("z", "j").replace("q", "k").replace("x", "ks")
    s = re.sub(r"c(?=[eiy])", "s", s).replace("ch", "C").replace("c", "k").replace("C", "c").replace("h", "")
    s = re.sub(r"[aeiouy]", "", s)
    return re.sub(r"(.)\1+", r"\1", s)


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        previous, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            previous, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, previous + (x != y))
    return row[-1]


wav, reference = sys.argv[1], json.load(open(sys.argv[2], encoding="utf-8"))
truth = skeleton(" ".join(t for _, _, t in reference))
here = os.path.dirname(os.path.abspath(__file__))
for spec in sys.argv[3:]:
    model, language, prompt = (spec.split(":", 2) + ["", ""])[:3]
    start = time.time()
    args = [sys.executable, os.path.join(here, "transcribe.py"), wav, model, "4", language] + ([prompt] if prompt else [])
    run = subprocess.run(args, capture_output=True, text=True, env={**os.environ, "HF_HUB_OFFLINE": "1", "PYTHONDONTWRITEBYTECODE": "1"})
    seconds = time.time() - start
    if run.returncode:
        print(f"{spec}: failed: {run.stderr.strip().splitlines()[-1][:200]}")
        continue
    words = [w for s in json.loads(run.stdout) for w in s["words"]]
    heard = [w["word"] for w in words if any(a - 0.2 <= (w["start"] + w["end"]) / 2 <= b + 0.2 for a, b, _ in reference)]
    error = distance(skeleton(" ".join(heard)), truth) / max(1, len(truth))
    peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss / 1024
    latin = sum(bool(re.search("[a-z]", w, re.I)) for w in heard) / max(1, len(heard))
    print(f"{spec}: error {error:.0%}, {len(heard)} words, {latin:.0%} in Roman script, {seconds:.0f}s, peak so far {peak:.0f} MB. {run.stderr.strip().splitlines()[-1]}")
    print("   ", " ".join(heard[:40]))
