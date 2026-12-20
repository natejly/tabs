# UNVERIFIED Homebrew cask for the Tabs app. Copy to a tap's Casks/ folder and fill in version and sha256 from the release.
# Nothing has been published: the repository is private and the release workflow has never run.
cask "tabs" do
  version "0.0.0"
  sha256 "REPLACE_WITH_RELEASE_SHA256"

  url "https://github.com/natejly/tabs/releases/download/v#{version}/Tabs-#{version}-arm64.dmg"
  name "Tabs"
  desc "Bots and coding agents in one window"
  homepage "https://github.com/natejly/tabs"

  depends_on macos: ">= :ventura"
  depends_on arch: :arm64

  app "Tabs.app"
  binary "#{appdir}/Tabs.app/Contents/Resources/tabs/tabs.mjs", target: "tabs-cli.mjs" # the app also installs ~/.local/bin/tabs itself on first launch

  zap trash: ["~/.boathouse", "~/Library/Application Support/Tabs"]
end
