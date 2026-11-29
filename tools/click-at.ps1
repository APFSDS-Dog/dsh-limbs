# Dev helper: click a screen coordinate inside the DSH window, after asserting DSH is foreground.
#   pwsh -File tools\click-at.ps1 -X 1924 -Y 148 [-Shot path]
param(
  [int]$X = 0,
  [int]$Y = 0,
  [string]$Shot = ''
)

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ClickWin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder t, int c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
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
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(60);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(40);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
}
"@

$hwnd = [ClickWin]::Find('DeepSeek Harness')
if ($hwnd -eq [IntPtr]::Zero) { Write-Error 'DSH window not found'; exit 1 }
[void][ClickWin]::ShowWindow($hwnd, 9)
[void][ClickWin]::BringWindowToTop($hwnd)
[void][ClickWin]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 400
if (-not [ClickWin]::IsForegroundOf($hwnd)) {
  Write-Error 'DSH is NOT the foreground window — refusing to click.'
  exit 2
}

$rect = New-Object ClickWin+RECT
[void][ClickWin]::GetWindowRect($hwnd, [ref]$rect)
Write-Output ("window rect: {0},{1} .. {2},{3}" -f $rect.Left, $rect.Top, $rect.Right, $rect.Bottom)
if ($X -lt $rect.Left -or $X -gt $rect.Right -or $Y -lt $rect.Top -or $Y -gt $rect.Bottom) {
  Write-Error ("({0},{1}) is outside the DSH window — refusing to click" -f $X, $Y)
  exit 3
}

[ClickWin]::Click($X, $Y)
Start-Sleep -Milliseconds 1200
Write-Output ("clicked {0},{1}" -f $X, $Y)

if ($Shot -ne '') {
  $bmp = New-Object System.Drawing.Bitmap ($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bmp.Size)
  $g.Dispose()
  $dir = Split-Path -Parent $Shot
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("shot: {0} ({1}x{2})" -f $Shot, ($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top))
}
