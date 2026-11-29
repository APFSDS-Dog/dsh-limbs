# Dev helper: resize the DSH main window (to exercise container-query breakpoints).
#   pwsh -File tools\resize-window.ps1 -W 880 -H 1100 [-Shot path]
param(
  [int]$W = 2197,
  [int]$H = 1304,
  [string]$Shot = ''
)

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ResizeWin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder t, int c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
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
}
"@

$hwnd = [ResizeWin]::Find('DeepSeek Harness')
if ($hwnd -eq [IntPtr]::Zero) { Write-Error 'DSH window not found'; exit 1 }
$before = New-Object ResizeWin+RECT
[void][ResizeWin]::GetWindowRect($hwnd, [ref]$before)
Write-Output ("before: {0},{1} size {2}x{3}" -f $before.Left, $before.Top,
  ($before.Right - $before.Left), ($before.Bottom - $before.Top))

# SWP_NOZORDER(0x4) | SWP_SHOWWINDOW(0x40)：位置保持左上角，只改尺寸
[void][ResizeWin]::SetWindowPos($hwnd, [IntPtr]::Zero, $before.Left, $before.Top, $W, $H, 0x0004 -bor 0x0040)
[void][ResizeWin]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 1200

$after = New-Object ResizeWin+RECT
[void][ResizeWin]::GetWindowRect($hwnd, [ref]$after)
Write-Output ("after : {0},{1} size {2}x{3}" -f $after.Left, $after.Top,
  ($after.Right - $after.Left), ($after.Bottom - $after.Top))

if ($Shot -ne '') {
  $bmp = New-Object System.Drawing.Bitmap ($after.Right - $after.Left), ($after.Bottom - $after.Top)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($after.Left, $after.Top, 0, 0, $bmp.Size)
  $g.Dispose()
  $dir = Split-Path -Parent $Shot
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("shot: {0} ({1}x{2})" -f $Shot, ($after.Right - $after.Left), ($after.Bottom - $after.Top))
}
