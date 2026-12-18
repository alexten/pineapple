# Draws the app icon (two playing cards on green felt) at the sizes iOS and the manifest need.
Add-Type -AssemblyName System.Drawing
function Get-RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = 2 * $r
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure(); return $p
}
function Get-Spade([single]$k) {
  $pts = @(50,6, 80,34,95,50,95,66, 95,79,85,88,73,88, 65,88,58,84,54,78, 55,86,58,92,64,96)
  $pts2 = @(36,96, 42,92,45,86,46,78, 42,84,35,88,27,88, 15,88,5,79,5,66, 5,50,20,34,50,6)
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  function P([int]$i, $a) { return New-Object System.Drawing.PointF (($a[$i] - 50) * $k), (($a[$i + 1] - 51) * $k) }
  $b1 = @(); for ($i = 0; $i -lt $pts.Count; $i += 2) { $b1 += (P $i $pts) }
  $b2 = @(); for ($i = 0; $i -lt $pts2.Count; $i += 2) { $b2 += (P $i $pts2) }
  $p.AddBeziers([System.Drawing.PointF[]]$b1)
  $p.AddBeziers([System.Drawing.PointF[]]$b2)
  $p.CloseFigure(); return $p
}
function New-Icon([int]$n, [string]$out) {
  $bmp = New-Object System.Drawing.Bitmap $n, $n
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $rect = New-Object System.Drawing.Rectangle 0, 0, $n, $n
  $c1 = [System.Drawing.Color]::FromArgb(255, 22, 104, 74); $c2 = [System.Drawing.Color]::FromArgb(255, 6, 36, 27)
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $c1, $c2, 65.0
  $g.FillRectangle($bg, $rect)
  $s = $n / 100.0
  $shadow = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(70, 0, 0, 0))
  $gold = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 244, 201, 93))
  $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 251, 251, 247))
  $ink = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 26, 30, 34))
  $w = 42 * $s; $h = 58 * $s; $r = 5 * $s
  foreach ($card in @(@(58, 49, 13, $gold), @(45, 52, -9, $white))) {
    $g.ResetTransform(); $g.TranslateTransform($card[0] * $s + 1.5 * $s, $card[1] * $s + 2 * $s); $g.RotateTransform($card[2])
    $g.FillPath($shadow, (Get-RoundRect (-$w / 2) (-$h / 2) $w $h $r))
    $g.ResetTransform(); $g.TranslateTransform($card[0] * $s, $card[1] * $s); $g.RotateTransform($card[2])
    $g.FillPath($card[3], (Get-RoundRect (-$w / 2) (-$h / 2) $w $h $r))
  }
  $g.FillPath($ink, (Get-Spade (0.3 * $s)))
  $g.Dispose()
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
}
$dir = Join-Path (Split-Path $PSScriptRoot -Parent) 'icons'
New-Icon 180 (Join-Path $dir 'icon-180.png')
New-Icon 192 (Join-Path $dir 'icon-192.png')
New-Icon 512 (Join-Path $dir 'icon-512.png')
Get-ChildItem $dir | Select-Object Name, Length
