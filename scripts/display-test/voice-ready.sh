#!/bin/bash
# Wait outside the session so preparation consumes neither a lease nor microphone time.
set -euo pipefail
choice=$(osascript - "$@" <<'APPLESCRIPT'
on run argv
    tell current application to activate
    set response to display dialog (item 1 of argv) & return & return & "点击准备好了后开始倒计时。等绿色提示再说，可以正常使用键鼠。" with title "OpenSkydive · 真人语音测试" buttons {"暂不测试", "准备好了"} default button "准备好了" giving up after 150
    if gave up of response then return "timeout"
    return button returned of response
end run
APPLESCRIPT
)
[[ "$choice" == "准备好了" ]]
