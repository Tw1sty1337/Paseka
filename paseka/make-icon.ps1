Add-Type -AssemblyName System.Drawing

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path

$cream = [System.Drawing.Color]::FromArgb(247, 243, 232)
$honey = [System.Drawing.Color]::FromArgb(224, 168, 30)
$dark = [System.Drawing.Color]::FromArgb(62, 42, 18)
$wing = [System.Drawing.Color]::FromArgb(235, 246, 250, 230)
$hexColor = [System.Drawing.Color]::FromArgb(232, 213, 160)

function Draw-Hex($g, [int]$cx, [int]$cy, [int]$r, $pen) {
    $pts = @()
    for ($i = 0; $i -lt 6; $i++) {
        $a = [Math]::PI / 180 * (-90 + 60 * $i)
        $pts += New-Object System.Drawing.Point([int]($cx + $r * [Math]::Cos($a)), [int]($cy + $r * [Math]::Sin($a)))
    }
    $g.DrawPolygon($pen, $pts)
}

$bmp = New-Object System.Drawing.Bitmap(512, 512)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear($cream)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic

$hexPen = New-Object System.Drawing.Pen($hexColor, 5)
Draw-Hex $g 105 105 62 $hexPen
Draw-Hex $g 405 120 48 $hexPen
Draw-Hex $g 92 390 52 $hexPen
Draw-Hex $g 420 395 64 $hexPen
$hexPen.Dispose()

$wingBrush = New-Object System.Drawing.SolidBrush($wing)
$wingPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(185, 171, 138), 4)
$g.TranslateTransform(200, 225)
$g.RotateTransform(-35)
$g.FillEllipse($wingBrush, -78, -34, 156, 68)
$g.DrawEllipse($wingPen, -78, -34, 156, 68)
$g.ResetTransform()
$g.TranslateTransform(312, 225)
$g.RotateTransform(35)
$g.FillEllipse($wingBrush, -78, -34, 156, 68)
$g.DrawEllipse($wingPen, -78, -34, 156, 68)
$g.ResetTransform()

$bodyRect = New-Object System.Drawing.Rectangle(170, 230, 172, 245)
$honeyBrush = New-Object System.Drawing.SolidBrush($honey)
$darkBrush = New-Object System.Drawing.SolidBrush($dark)
$darkPen = New-Object System.Drawing.Pen($dark, 7)
$g.FillEllipse($honeyBrush, $bodyRect)
$g.SetClip($bodyRect)
$g.FillRectangle($darkBrush, 170, 292, 172, 34)
$g.FillRectangle($darkBrush, 170, 350, 172, 30)
$g.FillRectangle($darkBrush, 170, 402, 172, 26)
$g.ResetClip()
$g.DrawEllipse($darkPen, $bodyRect)

$stinger = @(
    (New-Object System.Drawing.Point -ArgumentList 244, 470),
    (New-Object System.Drawing.Point -ArgumentList 268, 470),
    (New-Object System.Drawing.Point -ArgumentList 256, 495)
)
$g.FillPolygon($darkBrush, $stinger)

$headRect = New-Object System.Drawing.Rectangle(205, 105, 102, 96)
$g.FillEllipse($darkBrush, $headRect)

$eyeBrush = New-Object System.Drawing.SolidBrush($cream)
$g.FillEllipse($eyeBrush, 228, 142, 18, 22)
$g.FillEllipse($eyeBrush, 266, 142, 18, 22)

$antPen = New-Object System.Drawing.Pen($dark, 6)
$g.DrawLine($antPen, 238, 112, 214, 72)
$g.DrawLine($antPen, 274, 112, 298, 72)
$g.FillEllipse($darkBrush, 208, 64, 12, 12)
$g.FillEllipse($darkBrush, 292, 64, 12, 12)

$bmp.Save((Join-Path $dir 'icon-source.png'), [System.Drawing.Imaging.ImageFormat]::Png)

foreach ($size in @(180, 192, 512)) {
    $out = New-Object System.Drawing.Bitmap($size, $size)
    $og = [System.Drawing.Graphics]::FromImage($out)
    $og.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $og.DrawImage($bmp, 0, 0, $size, $size)
    $out.Save((Join-Path $dir "icon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $og.Dispose()
    $out.Dispose()
}

$antPen.Dispose(); $eyeBrush.Dispose(); $darkPen.Dispose(); $darkBrush.Dispose(); $honeyBrush.Dispose(); $wingPen.Dispose(); $wingBrush.Dispose(); $g.Dispose(); $bmp.Dispose()
Get-ChildItem -Path $dir -Filter 'icon-*.png' | Select-Object Name, Length
