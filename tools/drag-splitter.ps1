# Dev helper: drag the right sidebar's splitter by N pixels (to reach a target width).
#   pwsh -File tools\drag-splitter.ps1 -AtX 1404 -Y 600 -DeltaX -219 [-Shot path]
param(
  [int]$AtX = 1404,
  [int]$Y = 600,
  [int]$DeltaX = -219,
  [string]$Shot = ''
)

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class DragWin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder t, int c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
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
  public static void Drag(int x1, int y1, int x2, int y2) {
    SetCursorPos(x1, y1);
    System.Threading.Thread.Sleep(120);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);   // left down
    System.Threading.Thread.Sleep(120);
    int steps = 14;
    for (int i = 1; i <= steps; i++) {
      SetCursorPos(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps);
      System.Threading.Thread.Sleep(28);
    }
    System.Threading.Thread.Sleep(120);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);   // left up
  }
}
"@

$hwnd = [DragWin]::Find('DeepSeek Harness')
if ($hwnd -eq [IntPtr]::Zero) { Write-Error 'DSH window not found'; exit 1 }
[void][DragWin]::ShowWindow($hwnd, 9)
[void][DragWin]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 400
if (-not [DragWin]::IsForegroundOf($hwnd)) {
  Write-Error 'DSH is NOT the foreground window — refusing to drag.'
  exit 2
}

[DragWin]::Drag($AtX, $Y, $AtX + $DeltaX, $Y)
Start-Sleep -Milliseconds 900
Write-Output ("dragged from {0},{1} by {2}px" -f $AtX, $Y, $DeltaX)

if ($Shot -ne '') {
  $rect = New-Object DragWin+RECT
  [void][DragWin]::GetWindowRect($hwnd, [ref]$rect)
  $bmp = New-Object System.Drawing.Bitmap ($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bmp.Size)
  $g.Dispose()
  $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("shot: {0}" -f $Shot)
}
