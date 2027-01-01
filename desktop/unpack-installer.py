"""Takes the packed app out of the finished installer without running it, so that exactly that can be tested:
   python3 -I desktop/unpack-installer.py <Reeloveya-Setup.exe> <out.7z>"""
import struct, sys, zlib
data = open(sys.argv[1], "rb").read()
at, best = -1, None
while (at := data.find(b"7z\xbc\xaf\x27\x1c", at + 1)) >= 0:
    crc = struct.unpack_from("<I", data, at + 8)[0]
    if zlib.crc32(data[at + 12:at + 32]) != crc:
        continue
    offset, size = struct.unpack_from("<QQ", data, at + 12)
    end = at + 32 + offset + size
    if end <= len(data) and (not best or end - at > best[1] - best[0]):
        best = (at, end)
if not best:
    sys.exit("No packed app was found")
open(sys.argv[2], "wb").write(data[best[0]:best[1]])
print(f"{best[1] - best[0]} bytes")
