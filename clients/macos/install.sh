#!/bin/sh
# Installs boathouse-capture and two Quick Actions. Override dirs for testing:
#   BIN_DIR, SERVICES_DIR, CONF; set TABS_URL / TABS_CAPTURE_TOKEN to skip prompts.
set -e
TABS_URL=${TABS_URL:-$BOATHOUSE_URL}; TABS_CAPTURE_TOKEN=${TABS_CAPTURE_TOKEN:-$BOATHOUSE_CAPTURE_TOKEN} # names before the rename
HERE=$(cd "$(dirname "$0")" && pwd)
BIN_DIR="${BIN_DIR:-$HOME/.local/bin}"
SERVICES_DIR="${SERVICES_DIR:-$HOME/Library/Services}"
CONF="${CONF:-$HOME/.boathouse-capture}"

mkdir -p "$BIN_DIR" "$SERVICES_DIR"
cp "$HERE/boathouse-capture" "$BIN_DIR/boathouse-capture"
chmod 755 "$BIN_DIR/boathouse-capture"

if [ -z "$TABS_URL" ]; then
  printf 'Tabs URL [http://localhost:4000]: '; read -r TABS_URL
  TABS_URL=${TABS_URL:-http://localhost:4000}
fi
if [ -z "$TABS_CAPTURE_TOKEN" ]; then
  printf 'Capture token (Settings > Server & logs > Browser & Mac capture): '
  stty -echo 2>/dev/null || true; read -r TABS_CAPTURE_TOKEN; stty echo 2>/dev/null || true; echo
fi
[ -n "$TABS_CAPTURE_TOKEN" ] || { echo "token required" >&2; exit 1; }
umask 077
printf 'TABS_URL=%s\nTABS_CAPTURE_TOKEN=%s\n' "$TABS_URL" "$TABS_CAPTURE_TOKEN" > "$CONF"
chmod 600 "$CONF"

# make_workflow NAME INPUT_METHOD(0=stdin,1=args) SERVICE_INPUT_TYPE ACCEPT_TYPE SEND_KEY SEND_TYPE
make_workflow() {
  name=$1; method=$2; svctype=$3; accept=$4; sendkey=$5; sendtype=$6
  dir="$SERVICES_DIR/$name.workflow/Contents"
  mkdir -p "$dir"
  cat > "$dir/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSMenuItem</key>
			<dict>
				<key>default</key>
				<string>$name</string>
			</dict>
			<key>NSMessage</key>
			<string>runWorkflowAsService</string>
			<key>$sendkey</key>
			<array>
				<string>$sendtype</string>
			</array>
		</dict>
	</array>
</dict>
</plist>
PLIST
  cat > "$dir/document.wflow" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AMApplicationBuild</key>
	<string>534</string>
	<key>AMApplicationVersion</key>
	<string>2.10</string>
	<key>AMDocumentVersion</key>
	<string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Optional</key>
					<true/>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>AMActionVersion</key>
				<string>2.0.3</string>
				<key>AMApplication</key>
				<array>
					<string>Automator</string>
				</array>
				<key>AMParameterProperties</key>
				<dict>
					<key>COMMAND_STRING</key>
					<dict/>
					<key>CheckedForUserDefaultShell</key>
					<dict/>
					<key>inputMethod</key>
					<dict/>
					<key>shell</key>
					<dict/>
					<key>source</key>
					<dict/>
				</dict>
				<key>AMProvides</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>ActionBundlePath</key>
				<string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key>
				<string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key>
					<string>"\$HOME/.local/bin/boathouse-capture" "\$@"</string>
					<key>CheckedForUserDefaultShell</key>
					<true/>
					<key>inputMethod</key>
					<integer>$method</integer>
					<key>shell</key>
					<string>/bin/sh</string>
					<key>source</key>
					<string></string>
				</dict>
				<key>BundleIdentifier</key>
				<string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key>
				<string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key>
				<false/>
				<key>CanShowWhenRun</key>
				<true/>
				<key>Category</key>
				<array>
					<string>AMCategoryUtilities</string>
				</array>
				<key>Class Name</key>
				<string>RunShellScriptAction</string>
				<key>InputUUID</key>
				<string>$(uuidgen)</string>
				<key>Keywords</key>
				<array>
					<string>Shell</string>
					<string>Script</string>
				</array>
				<key>OutputUUID</key>
				<string>$(uuidgen)</string>
				<key>UUID</key>
				<string>$(uuidgen)</string>
				<key>UnlocalizedApplications</key>
				<array>
					<string>Automator</string>
				</array>
				<key>arguments</key>
				<dict/>
				<key>conversionLabel</key>
				<integer>0</integer>
				<key>isViewVisible</key>
				<integer>1</integer>
				<key>location</key>
				<string>309.000000:305.000000</string>
				<key>nibPath</key>
				<string>/System/Library/Automator/Run Shell Script.action/Contents/Resources/Base.lproj/main.nib</string>
			</dict>
			<key>isViewVisible</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>connectors</key>
	<dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleIDsByPath</key>
		<dict/>
		<key>applicationPaths</key>
		<array/>
		<key>inputTypeIdentifier</key>
		<string>$svctype</string>
		<key>outputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>presentationMode</key>
		<integer>15</integer>
		<key>processesInput</key>
		<false/>
		<key>serviceInputTypeIdentifier</key>
		<string>$svctype</string>
		<key>serviceOutputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key>
		<false/>
		<key>systemImageName</key>
		<string>NSActionTemplate</string>
		<key>useAutomaticInputType</key>
		<false/>
		<key>workflowTypeIdentifier</key>
		<string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
PLIST
  plutil -lint "$dir/Info.plist" "$dir/document.wflow" >/dev/null
}

make_workflow "Send to Tabs" 0 com.apple.Automator.text NSSendTypes public.utf8-plain-text
make_workflow "Send Files to Tabs" 1 com.apple.Automator.fileSystemObject NSSendFileTypes public.item

/System/Library/CoreServices/pbs -update 2>/dev/null || true
echo "Installed. Quick Actions: Services menu (text) and Finder right-click > Quick Actions (files)."
echo "If they don't appear: System Settings > Keyboard > Keyboard Shortcuts > Services."
