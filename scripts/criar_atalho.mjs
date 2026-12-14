import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { PROJECT_ROOT } from '../server/config.js';

/**
 * Gera um ícone .ico próprio do PRO FINANCES (paleta #2D2A26 + #C87941)
 * usando .NET System.Drawing (nativo do Windows, zero dependências npm).
 */
function gerarIconeIco(icoPath) {
  fs.mkdirSync(path.dirname(icoPath), { recursive: true });

  const ps = `
Add-Type -AssemblyName System.Drawing

$outPath = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:ICO_PATH_B64))
$size = 256
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([System.Drawing.Color]::Transparent)

# Fundo arredondado #2D2A26
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$r = 46
$rect = New-Object System.Drawing.Rectangle(12, 12, 232, 232)
$path.AddArc($rect.X, $rect.Y, $r, $r, 180, 90)
$path.AddArc($rect.Right - $r, $rect.Y, $r, $r, 270, 90)
$path.AddArc($rect.Right - $r, $rect.Bottom - $r, $r, $r, 0, 90)
$path.AddArc($rect.X, $rect.Bottom - $r, $r, $r, 90, 90)
$path.CloseFigure()

$bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(45, 42, 38))
$g.FillPath($bgBrush, $path)

# Borda sutil terracota #C87941
$borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(200, 121, 65), 8)
$g.DrawPath($borderPen, $path)

# Barras ascendentes de crescimento financeiro
$barBrush1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(122, 139, 118))
$barBrush2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(200, 121, 65))
$g.FillRectangle($barBrush1, 56, 152, 28, 48)
$g.FillRectangle($barBrush1, 98, 126, 28, 74)
$g.FillRectangle($barBrush2, 140, 96, 28, 104)
$g.FillRectangle($barBrush2, 182, 62, 24, 138)

# Texto "PF" discreto no topo esquerdo
$font = New-Object System.Drawing.Font('Segoe UI', 40, [System.Drawing.FontStyle]::Bold)
$txtBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(249, 248, 246))
$g.DrawString('PF', $font, $txtBrush, 46, 36)

$msPng = New-Object System.IO.MemoryStream
$bmp.Save($msPng, [System.Drawing.Imaging.ImageFormat]::Png)
$pngBytes = $msPng.ToArray()

# Empacota PNG 256x256 dentro de container ICO padrão (suportado nativamente no Windows)
$fs = [System.IO.File]::Open($outPath, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)   # Reserved
$bw.Write([UInt16]1)   # Type = ICO
$bw.Write([UInt16]1)   # Count = 1
$bw.Write([Byte]0)     # Width (0 = 256)
$bw.Write([Byte]0)     # Height (0 = 256)
$bw.Write([Byte]0)     # ColorCount
$bw.Write([Byte]0)     # Reserved
$bw.Write([UInt16]1)   # Planes
$bw.Write([UInt16]32)  # BitCount
$bw.Write([UInt32]$pngBytes.Length) # BytesInRes
$bw.Write([UInt32]22)  # ImageOffset (6 + 16)
$bw.Write($pngBytes)
$bw.Close()
$fs.Close()

$g.Dispose()
$bmp.Dispose()
Write-Output $outPath
`;

  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
    {
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, ICO_PATH_B64: Buffer.from(icoPath, 'utf8').toString('base64') },
    }
  );
}

function criarAtalhoDesktop({ vbsPath, workingDir, icoPath }) {
  const payload = {
    name: 'PRO Finances.lnk',
    target: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe'),
    arguments: `"${vbsPath}"`,
    workingDir,
    icoPath,
    description: 'PRO Finances - Controle Financeiro Pessoal e Uber Hub',
  };

  const ps = `
$data = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:SHORTCUT_B64)) | ConvertFrom-Json
$desktop = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desktop $data.name

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnkPath)
$shortcut.TargetPath = $data.target
$shortcut.Arguments = $data.arguments
$shortcut.WorkingDirectory = $data.workingDir
$shortcut.Description = $data.description
if (Test-Path $data.icoPath) {
  $shortcut.IconLocation = "$($data.icoPath),0"
}
$shortcut.Save()
Write-Output $lnkPath
`;

  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      env: {
        ...process.env,
        SHORTCUT_B64: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
      },
    }
  );

  return out.trim();
}

const icoPath = path.join(PROJECT_ROOT, 'public', 'pro-finances.ico');
const vbsPath = path.join(PROJECT_ROOT, 'launcher', 'start.vbs');

if (!fs.existsSync(icoPath)) {
  gerarIconeIco(icoPath);
  console.log(`[Atalho] Ícone gerado em: ${icoPath}`);
}

const lnkPath = criarAtalhoDesktop({
  vbsPath,
  workingDir: PROJECT_ROOT,
  icoPath,
});

console.log(`[Atalho] Atalho criado com sucesso na Área de Trabalho: ${lnkPath}`);
