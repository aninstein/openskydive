// Playwright emulates document focus even in background windows. Always
// corroborate it with a separate foreground check before issuing input.
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const helper=fileURLToPath(new URL('../bin/compat/OpenSkydive.app/Contents/MacOS/OpenSkydive',import.meta.url))
const windowsCheck=`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Foreground {
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd,StringBuilder text,int max);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
}
'@
$w=[Foreground]::GetForegroundWindow()
[uint32]$ownerId=0
[void][Foreground]::GetWindowThreadProcessId($w,[ref]$ownerId)
if ((Get-Process -Id $ownerId).ProcessName -ne 'Code') {exit 1}
$s=New-Object System.Text.StringBuilder 1024
[void][Foreground]::GetWindowText($w,$s,$s.Capacity)
if ($s.ToString() -ceq $env:OPENSKY_EXPECT_WINDOW) {Write-Output yes}
`
const options={timeout:4000,encoding:'utf8',stdio:['pipe','pipe','ignore']}
export function foreground(title){
  if(!title || /[\r\n\x00]/.test(title))return false
  try {
    if(process.platform==='darwin'){
      const check=JSON.parse(execFileSync(helper,['--ide-focus'],{...options,input:title+'\n'}))
      return check.focused===true
    }
    if(process.platform==='win32'){
      const answer=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',windowsCheck],
        {...options,env:{...process.env,OPENSKY_EXPECT_WINDOW:title}})
      return answer.trim()==='yes'
    }
    if(process.platform==='linux')
      return execFileSync('xdotool',['getactivewindow','getwindowname'],options).trim()===title
  }catch{}
  return false
}
export function requireSession(){
  if(process.platform==='darwin'){
    const result=JSON.parse(execFileSync(helper,['--ide-focus'],{...options,input:'\n'}))
    if(result.locked)throw Error('Unlock the desktop before starting VS Code')
  }else if(process.platform==='linux'){
    if(!process.env.DISPLAY)throw Error('An X11 desktop is required')
    execFileSync('xdotool',['getdisplaygeometry'],options)
  }else if(process.platform!=='win32')throw Error('No foreground adapter for this platform')
}
