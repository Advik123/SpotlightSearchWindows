param(
  [Parameter(Mandatory = $true)]
  [string]$InFile
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

[ComImport]
[Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItemImageFactory {
  [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm);
}

[StructLayout(LayoutKind.Sequential)]
public struct SIZE {
  public int cx;
  public int cy;
  public SIZE(int x, int y) { cx = x; cy = y; }
}

public static class ShellIcon {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [In] ref Guid riid, out IShellItemImageFactory ppv);

  [DllImport("gdi32.dll")]
  static extern bool DeleteObject(IntPtr hObject);

  public static string PngBase64(string path, int size) {
    Guid guid = typeof(IShellItemImageFactory).GUID;
    IShellItemImageFactory factory;
    SHCreateItemFromParsingName(path, IntPtr.Zero, ref guid, out factory);
    IntPtr hbm;
    int hr = factory.GetImage(new SIZE(size, size), 0x1, out hbm);
    if (hr != 0) throw new Exception("GetImage failed: " + hr);
    try {
      using (Bitmap bmp = Bitmap.FromHbitmap(hbm))
      using (MemoryStream ms = new MemoryStream()) {
        bmp.Save(ms, ImageFormat.Png);
        return Convert.ToBase64String(ms.ToArray());
      }
    } finally {
      DeleteObject(hbm);
    }
  }
}
"@ -ReferencedAssemblies System.Drawing

function Resolve-Candidate([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  if ($raw.ToLower().EndsWith(".lnk") -and (Test-Path -LiteralPath $raw)) {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($raw)
    if ($shortcut.IconLocation) {
      $iconPath = ($shortcut.IconLocation -split ",")[0]
      if ($iconPath -and (Test-Path -LiteralPath $iconPath)) { return $iconPath }
    }
    if ($shortcut.TargetPath -and (Test-Path -LiteralPath $shortcut.TargetPath)) {
      return $shortcut.TargetPath
    }
  }
  return $raw
}

$paths = Get-Content -LiteralPath $InFile -Raw -Encoding UTF8 | ConvertFrom-Json
$result = @{}
foreach ($path in $paths) {
  try {
    $candidate = Resolve-Candidate ([string]$path)
    if (-not $candidate) { continue }
    $b64 = [ShellIcon]::PngBase64($candidate, 48)
    if (-not $b64 -and $candidate -ne $path) {
      $b64 = [ShellIcon]::PngBase64([string]$path, 48)
    }
    if ($b64) {
      $result[[string]$path] = "data:image/png;base64,$b64"
    }
  } catch {
    # leave missing icons empty
  }
}

$json = $result | ConvertTo-Json -Compress
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output $json
