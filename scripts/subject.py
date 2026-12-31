"""Finds where a face is in sampled frames. Position only: nothing is identified or stored."""
import json, sys
try:
    import cv2
except ImportError:
    print(json.dumps({"error": "OpenCV is not installed"}))
    raise SystemExit(0)

if not hasattr(cv2, "CascadeClassifier"):
    print(json.dumps({"error": "OpenCV 5 has no face detector: install opencv-python-headless below 5"}))
    raise SystemExit(0)

cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
found = []
for name in sys.argv[1:]:
    image = cv2.imread(name, cv2.IMREAD_GRAYSCALE)
    if image is None:
        found.append(None)
        continue
    h, w = image.shape
    faces = cascade.detectMultiScale(cv2.equalizeHist(image), scaleFactor=1.1, minNeighbors=6, minSize=(w // 16, w // 16))
    if len(faces):
        x, y, fw, fh = max(faces, key=lambda f: f[2] * f[3])
        found.append([round(float(x + fw / 2) / w, 3), round(float(y + fh / 2) / h, 3), round(float(fw) / w, 3)])
    else:
        found.append(None)
print(json.dumps({"faces": found}))
