# The Bot's computer with a screen. Opt-in: build once with `pnpm box:build` (tag boathouse-box-display:4).
# Superset of the default box (node 20, npm, git, curl, python3, build tools) so existing Bots keep working after a reset.
FROM node:20-bookworm@sha256:8f693eaa7e0a8e71560c9a82b55fd54c2ae920a2ba5d2cde28bac7d1c01c9ba5

# apt packages are deliberately NOT version-pinned: Debian stable drops the old version from the archive on any point or security update, so a pin breaks
# the build (chromium=155... did). The base image digest above is the reproducibility anchor. xvfb: virtual X display. openbox: tiny window manager. chromium: the Bot's browser. x11vnc: RFB server (loopback only, no password:
# nothing reaches it except through the Boathouse server). xdotool/scrot/imagemagick: input, screenshots, JPEG resize. socat: byte pipe
# for the server's `docker exec`. x11-xserver-utils: xsetroot (desktop colour). tint2: the dock (launchers). lxterminal (+ jetbrains mono): the Terminal, xterm its fallback. pcmanfm + adwaita-icon-theme: the file manager. fonts: pages render text and emoji.
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    openbox \
    chromium \
    x11vnc \
    x11-xserver-utils \
    tint2 \
    xterm \
    lxterminal \
    pcmanfm \
    adwaita-icon-theme \
    fonts-jetbrains-mono \
    xdotool \
    scrot \
    imagemagick \
    socat \
    fonts-noto-core \
    fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable

# Tag :3: the Bot's input, window and clipboard tools and the common command-line tools. xclip: the clipboard (computer tool). wmctrl: window list, focus, move,
# close (computer_window). x11-utils: xwininfo, xprop. libgtk-3-bin: gtk-launch (starts an app from its .desktop entry). mousepad: a text editor. zathura (PDF)
# and feh (images): light viewers. jq, ripgrep, less, unzip, zip: the usual shell tools. Packages only: no sudo, no setuid helper, no service, no port; no GUI LibreOffice.
RUN apt-get update && apt-get install -y --no-install-recommends \
    xclip \
    wmctrl \
    x11-utils \
    libgtk-3-bin \
    mousepad \
    jq \
    ripgrep \
    less \
    unzip \
    zip \
    zathura \
    feh \
 && rm -rf /var/lib/apt/lists/*

# Decks: the Bot builds .pptx with python-pptx (not packaged in bookworm, so pip; pinned), renders them with LibreOffice + poppler and looks at the PNGs.
# Word and Excel files: python-docx and openpyxl (pip, pinned), checked through LibreOffice Writer and Calc headless -> PDF -> PNG. Components only, never the libreoffice meta-package.
# Carlito/Caladea/Liberation are metric-compatible with Calibri/Cambria/Arial/Times, so the render matches PowerPoint's line breaks. Helper scripts: render.py, check.py, grid.py.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-impress-nogui \
    libreoffice-writer-nogui \
    libreoffice-calc-nogui \
    poppler-utils \
    python3-pip \
    python3-pil \
    python3-lxml \
    fonts-crosextra-carlito \
    fonts-crosextra-caladea \
    fonts-liberation2 \
 && pip3 install --no-cache-dir --break-system-packages python-pptx==1.0.2 python-docx==1.1.2 openpyxl==3.1.5 \
 && rm -rf /var/lib/apt/lists/*

# Tag :4: accessibility. at-spi2-core: the AT-SPI registry and bus launcher. dbus, dbus-x11: dbus-daemon for one private session bus per user (no system bus, no service, no port).
# python3-gi + gir1.2-atspi-2.0: what box-a11y reads and acts through. Packages only: no sudo, no setuid helper.
RUN apt-get update && apt-get install -y --no-install-recommends \
    at-spi2-core \
    dbus \
    dbus-x11 \
    python3-gi \
    gir1.2-atspi-2.0 \
 && rm -rf /var/lib/apt/lists/*

# Two unprivileged users. `box` runs everything the Bot can reach (box_shell, code mode, file tools, deliver); `chrome` owns the screen and
# Chromium, and its home (the browser profile, with any imported logins) is 0700. The two share no group, there is no sudo, the accounts have
# no password and no-new-privileges is set, so the Bot's shell cannot read, signal or attach to the browser. Chromium's DevTools is a pipe
# held by box-cdp-broker and shared on a unix socket inside chrome's 0700 home: no TCP port the Bot could reach. Chromium still needs
# --no-sandbox (the container is the sandbox: caps dropped, no-new-privileges, no host mounts, no published ports). No EXPOSE on purpose.
RUN useradd -m -u 1100 -s /bin/bash box && useradd -m -u 1101 -s /usr/sbin/nologin chrome \
 && chmod 700 /home/box /home/chrome && install -d -o chrome -g chrome -m 700 /home/chrome/run /home/chrome/log \
 && passwd -l root >/dev/null && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
# DISPLAY=:1 so GUI programs from box_shell land on the visible screen. /usr/local/bin/chromium (before /usr/bin in PATH) shows a window instead of headless.
ENV DISPLAY=:1
COPY box-display box-display-stop box-browser box-cdp-broker box-provision box-term box-term-listen box-a11y box-a11y-bus /usr/local/bin/
COPY chromium-wrapper /usr/local/bin/chromium
# Browser libraries in the Bot's shell use that headed wrapper too.
COPY box-env.sh /etc/profile.d/box-env.sh
COPY tint2rc /etc/xdg/tint2/tint2rc
# System-wide lxterminal defaults (read when ~/.config/lxterminal is absent).
COPY lxterminal.conf /usr/share/lxterminal/lxterminal.conf
COPY browser.desktop terminal.desktop files.desktop /usr/local/share/boathouse/
COPY pptx /usr/local/share/boathouse/pptx/
RUN chmod 755 /usr/local/bin/box-display /usr/local/bin/box-display-stop /usr/local/bin/box-browser /usr/local/bin/box-cdp-broker /usr/local/bin/box-provision /usr/local/bin/box-term /usr/local/bin/box-term-listen /usr/local/bin/box-a11y /usr/local/bin/box-a11y-bus /usr/local/bin/chromium && chmod 644 /etc/profile.d/box-env.sh && chmod 755 /usr/local/share/boathouse/pptx/*.py
