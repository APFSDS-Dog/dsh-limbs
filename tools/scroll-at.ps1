# Dev helper: scroll the mouse wheel at a screen point inside the DSH window.
#   pwsh -File tools\scroll-at.ps1 -X 2000 -Y 700 -Ticks -5 [-Shot path]
param(
  [int]$X = 0,
  [int]$Y = 0,
  [int]$Ticks = -3,
  [string]$Shot = ''
)

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ScrollWin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder t, int c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, IntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  public static IntPtr Find(string t) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512);
      GetWindowTextW(h, sb, 512);
      if (sb.ToString().Contains(t)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static bool IsForegroundOf(IntPtr hWnd) {
    IntPtr fg = GetForegroundWindow();
    if (fg == hWnd) return true;
    uint fgPid, hPid;
    GetWindowThreadProcessId(fg, out fgPid);
    GetWindowThreadProcessId(hWnd, out hPid);
    return fgPid == hPid;
  }
  public static void Wheel(int x, int y, int ticks) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(80);
    mouse_event(0x0800, 0, 0, ticks * 120, IntPtr.Zero);
  }
}
"@

$hwnd = [ScrollWin]::Find('DeepSeek Harness')
if ($hwnd -eq [IntPtr]::Zero) { Write-Error 'DSH window not found'; exit 1 }
[void][ScrollWin]::ShowWindow($hwnd, 9)
[void][ScrollWin]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 300
if (-not [ScrollWin]::IsForegroundOf($hwnd)) { Write-Error 'DSH is NOT foreground'; exit 2 }

[ScrollWin]::Wheel($X, $Y, $Ticks)
Start-Sleep -Milliseconds 700
Write-Output ("scrolled {0} ticks at {1},{2}" -f $Ticks, $X, $Y)

if ($Shot -ne '') {
  & (Join-Path $PSScriptRoot 'capture-window.ps1') -Out $Shot | Out-Null
}
