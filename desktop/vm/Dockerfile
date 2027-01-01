# A virtual computer for testing the installer. Nothing is installed on the host.
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends qemu-system-x86 qemu-utils ovmf swtpm genisoimage python3 netcat-openbsd && rm -rf /var/lib/apt/lists/*
COPY start.sh collect.py autounattend.xml guest.ps1 /vm/
ENTRYPOINT ["/vm/start.sh"]
