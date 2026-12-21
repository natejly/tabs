#!/bin/sh
cd /var/folders/1p/37rbx0v13zb8r6sc4pby6lpc0000gn/T//qfc1spike
MODE=nocsp APORT=46201 BOATHOUSE_NO_FOCUS=1 /Users/natejly/Desktop/personal-agent/wt.noindex/qf-qf-c1/packages/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron main.js --user-data-dir=/var/folders/1p/37rbx0v13zb8r6sc4pby6lpc0000gn/T//qfc1spike/ud1 > out1.txt 2>&1
MODE=csp CSP="$(cat csp.txt)" APORT=46202 BOATHOUSE_NO_FOCUS=1 /Users/natejly/Desktop/personal-agent/wt.noindex/qf-qf-c1/packages/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron main.js --user-data-dir=/var/folders/1p/37rbx0v13zb8r6sc4pby6lpc0000gn/T//qfc1spike/ud2 > out2.txt 2>&1
echo done > done.txt
