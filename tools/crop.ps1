# Dev helper: crop a screenshot region and upscale it, to measure UI coordinates.
#   pwsh -File tools/crop.ps1 -In shots\x.png -Out shots\crop.png -X 1060 -Y 30 -W 700 -H 60 [-Scale 3]
param(
  [Parameter(Mandatory = $true)][string]$In,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 0,
  [int]$H = 0,
  [double]$Scale = 3
)

Add-Type -AssemblyName System.Drawing

$source = [System.Drawing.Image]::FromFile((Resolve-Path $In))
try {
  if ($W -le 0) { $W = $source.Width - $X }
  if ($H -le 0) { $H = $source.Height - $Y }
  $W = [Math]::Min($W, $source.Width - $X)
  $H = [Math]::Min($H, $source.Height - $Y)
  $targetW = [int]($W * $Scale)
  $targetH = [int]($H * $Scale)
  $bmp = New-Object System.Drawing.Bitmap $targetW, $targetH
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $rect = New-Object System.Drawing.Rectangle $X, $Y, $W, $H
  $dest = New-Object System.Drawing.Rectangle 0, 0, $targetW, $targetH
  $g.DrawImage($source, $dest, $rect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $dir = Split-Path -Parent $Out
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ("crop: {0},{1} {2}x{3} -> {4}x{5} {6}" -f $X, $Y, $W, $H, $targetW, $targetH, $Out)
} finally {
  $source.Dispose()
}
