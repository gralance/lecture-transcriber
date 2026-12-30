#!/bin/zsh
# 開機（登入）自動啟動課堂逐字稿 App（macOS launchd）。用法：scripts/autostart.sh on | off | status
# plist 在執行 on 時依目前環境產生（node 路徑、專案位置、$HOME），repo 裡不存任何個人路徑。
set -e
LABEL=io.github.lecture-transcriber
DIR="$(cd "$(dirname "$0")/.." && pwd)"
DST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/lecture-transcriber.log"
DOMAIN="gui/$(id -u)"

write_plist() {
  local node; node="$(command -v node)" || { echo "找不到 node，請先安裝 Node.js"; exit 1; }
  cat > "$DST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$node</string><string>server.js</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$node"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
  plutil -lint "$DST" >/dev/null
}

case "$1" in
  on)
    if lsof -nP -iTCP:5317 -sTCP:LISTEN >/dev/null 2>&1 && ! launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
      echo "5317 已有手動啟動的 App 在跑：請先關掉它（Ctrl+C），再執行 on。"; exit 1; fi
    mkdir -p "$(dirname "$DST")"
    write_plist
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$DST"
    echo "已開啟：之後每次登入都會自動啟動。日誌：$LOG" ;;
  off)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$DST"; echo "已關閉自動啟動（App 也已停止）。" ;;
  status)
    launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E "state|pid" || echo "未設定自動啟動" ;;
  *) echo "用法：$0 on | off | status"; exit 1 ;;
esac
