# The Bot's shell (bash -l): browser libraries use the headed Chromium wrapper (DISPLAY=:1 is set in the image).
export CHROME_PATH=/usr/local/bin/chromium PUPPETEER_EXECUTABLE_PATH=/usr/local/bin/chromium PUPPETEER_SKIP_DOWNLOAD=1
# Accessibility for GUI programs the Bot starts: they join the Bot's own bus, which the screen user's bus never shares.
if [ "$(id -un)" = box ] && command -v box-a11y-bus >/dev/null 2>&1; then
  eval "$(box-a11y-bus env 2>/dev/null)"
  export GTK_MODULES=gail:atk-bridge QT_ACCESSIBILITY=1 NO_AT_BRIDGE=0
fi
