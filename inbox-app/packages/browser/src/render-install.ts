/**
 * Puts Chrome and agent-browser on a plain Render machine (Debian, with Node).
 * The versions are fixed and Chrome's download is checked, so the same script
 * always gives the same machine. The browser runs as a user without rights.
 */
export const INSTALL_SCRIPT = `#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
CHROME_VERSION=159.0.8154.59
CHROME_SHA256=175781202ddace36fc99c5f7ea3d610bb43a6e0bebe318ac61fd4480b0d3f693
AGENT_BROWSER_VERSION=0.45.1

apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl unzip util-linux \\
  libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libdbus-1-3 libxkbcommon0 \\
  libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 \\
  libatspi2.0-0 libx11-6 libxcb1 libxext6 fonts-liberation fonts-noto-color-emoji fonts-wqy-zenhei

work=$(mktemp -d)
curl -fsSL --proto =https -o "$work/chrome.zip" "https://storage.googleapis.com/chrome-for-testing-public/$CHROME_VERSION/linux64/chrome-headless-shell-linux64.zip"
echo "$CHROME_SHA256  $work/chrome.zip" | sha256sum -c -
unzip -q "$work/chrome.zip" -d /opt
ln -sfn /opt/chrome-headless-shell-linux64/chrome-headless-shell /usr/local/bin/chrome-headless-shell
rm -rf "$work"

npm install --global --no-fund --no-audit "agent-browser@$AGENT_BROWSER_VERSION"
id -u browser >/dev/null 2>&1 || useradd --create-home --shell /usr/sbin/nologin browser
/usr/local/bin/chrome-headless-shell --version
agent-browser --version
`;
