# The Bot's shell (bash -l): browser libraries use the headed Chromium wrapper (DISPLAY=:1 is set in the image).
export CHROME_PATH=/usr/local/bin/chromium PUPPETEER_EXECUTABLE_PATH=/usr/local/bin/chromium PUPPETEER_SKIP_DOWNLOAD=1
