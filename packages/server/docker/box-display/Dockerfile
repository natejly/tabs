# The Bot's computer with a screen. Opt-in: build once with `pnpm box:build` (tag grokbot-box-display:1).
# Superset of the default box (node 20, npm, git, curl, python3, build tools) so existing Bots keep working after a reset.
FROM node:20-bookworm@sha256:8f693eaa7e0a8e71560c9a82b55fd54c2ae920a2ba5d2cde28bac7d1c01c9ba5

# xvfb: virtual X display. openbox: tiny window manager. chromium: the Bot's browser. x11vnc: RFB server (loopback only, no password:
# nothing reaches it except through the Boathouse server). xdotool/scrot/imagemagick: input, screenshots, JPEG resize. socat: byte pipe
# for the server's `docker exec`. fonts: pages render text and emoji.
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb=2:21.1.7-3+deb12u13 \
    openbox=3.6.1-10 \
    chromium=155.0.8059.79-1~deb12u1 \
    x11vnc=0.9.16-9 \
    xdotool=1:3.20160805.1-5 \
    scrot=1.8.1-1 \
    imagemagick=8:6.9.11.60+dfsg-1.6+deb12u13 \
    socat=1.7.4.4-2 \
    fonts-noto-core=20201225-1 \
    fonts-noto-color-emoji=2.042-0+deb12u1 \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable

# The container runs as root like the default box (existing /home/box volumes are root-owned), so Chromium needs --no-sandbox;
# the container is the sandbox (caps dropped, no-new-privileges, no host mounts, no published ports). No EXPOSE on purpose.
COPY box-display box-display-stop box-browser /usr/local/bin/
RUN chmod +x /usr/local/bin/box-display /usr/local/bin/box-display-stop /usr/local/bin/box-browser
