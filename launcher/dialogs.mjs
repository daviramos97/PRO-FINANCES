import { execFileSync } from 'child_process';

function formatarDataBr(isoStr) {
  if (!isoStr) return 'Não registrado';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function executarPowerShellDialogo(psScript, payload) {
  const encodedScript = Buffer.from(psScript, 'utf16le').toString('base64');
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');

  const stdout = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-WindowStyle', 'Hidden', '-STA', '-EncodedCommand', encodedScript],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, DIALOG_PAYLOAD_B64: payloadB64 },
      windowsHide: true,
    }
  );

  return String(stdout || '').trim();
}

/**
 * Exibe alerta gráfico nativo (centralizado e TopMost).
 */
export function mostrarErro(titulo, mensagem) {
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$data = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:DIALOG_PAYLOAD_B64)) | ConvertFrom-Json

$form = New-Object System.Windows.Forms.Form
$form.Text = $data.titulo
$form.Size = New-Object System.Drawing.Size(520, 260)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(249, 248, 246)
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)

$header = New-Object System.Windows.Forms.Panel
$header.Dock = 'Top'
$header.Height = 46
$header.BackColor = [System.Drawing.Color]::FromArgb(45, 42, 38)
$form.Controls.Add($header)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = "PRO FINANCES  |  " + $data.titulo
$lblTitle.ForeColor = [System.Drawing.Color]::White
$lblTitle.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10.5)
$lblTitle.AutoSize = $true
$lblTitle.Location = New-Object System.Drawing.Point(16, 13)
$header.Controls.Add($lblTitle)

$txt = New-Object System.Windows.Forms.TextBox
$txt.Multiline = $true
$txt.ReadOnly = $true
$txt.BorderStyle = 'None'
$txt.BackColor = [System.Drawing.Color]::FromArgb(249, 248, 246)
$txt.ForeColor = [System.Drawing.Color]::FromArgb(31, 41, 55)
$txt.Location = New-Object System.Drawing.Point(20, 62)
$txt.Size = New-Object System.Drawing.Size(465, 108)
$txt.Text = $data.mensagem
$txt.TabStop = $false
$form.Controls.Add($txt)

$btnOk = New-Object System.Windows.Forms.Button
$btnOk.Text = 'OK'
$btnOk.Size = New-Object System.Drawing.Size(110, 34)
$btnOk.Location = New-Object System.Drawing.Point(375, 178)
$btnOk.BackColor = [System.Drawing.Color]::FromArgb(200, 121, 65)
$btnOk.ForeColor = [System.Drawing.Color]::White
$btnOk.FlatStyle = 'Flat'
$btnOk.FlatAppearance.BorderSize = 0
$btnOk.DialogResult = [System.Windows.Forms.DialogResult]::OK
$form.AcceptButton = $btnOk
$form.CancelButton = $btnOk
$form.Controls.Add($btnOk)

$form.Add_Shown({ $form.Activate(); $btnOk.Focus() })
[void]$form.ShowDialog()
Write-Output 'ok'
`;

  try {
    return executarPowerShellDialogo(ps, { titulo, mensagem });
  } catch {
    console.error(`[ALERTA] ${titulo}: ${mensagem}`);
    return 'ok';
  }
}

/**
 * Diálogo de trava ativa: exibe máquina, usuário e tempo desde o último sinal,
 * com botões "Cancelar" (padrão) e "Abrir mesmo assim (forçar)".
 */
export function mostrarDialogoTrava(infoTrava) {
  const lock = infoTrava?.lock || {};
  const minutos = infoTrava?.minutosDesdeHeartbeat;
  const tempoTexto =
    minutos === null || minutos === undefined
      ? 'recentemente'
      : minutos === 0
      ? 'há menos de 1 minuto'
      : minutos === 1
      ? 'há 1 minuto'
      : `há ${minutos} minutos`;

  const mensagem = [
    `O PRO FINANCES parece estar aberto em outro local:`,
    ``,
    `• Computador: ${lock.maquina || 'Desconhecido'}`,
    `• Usuário: ${lock.usuario || 'Desconhecido'}`,
    `• Último sinal: ${tempoTexto} (${formatarDataBr(lock.heartbeat_em || lock.iniciado_em)})`,
    ``,
    `Abrir simultaneamente em dois computadores pode gerar conflito de dados.`,
    `Feche o sistema no outro computador antes de continuar, ou clique em forçar apenas se tiver certeza de que ele já foi encerrado.`,
  ].join('\r\n');

  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$data = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:DIALOG_PAYLOAD_B64)) | ConvertFrom-Json
$script:choice = 'cancelar'

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Sistema em uso'
$form.Size = New-Object System.Drawing.Size(560, 325)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(249, 248, 246)
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)

$header = New-Object System.Windows.Forms.Panel
$header.Dock = 'Top'
$header.Height = 48
$header.BackColor = [System.Drawing.Color]::FromArgb(45, 42, 38)
$form.Controls.Add($header)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = 'PRO FINANCES  |  Trava de Uso Compartilhado Ativa'
$lblTitle.ForeColor = [System.Drawing.Color]::White
$lblTitle.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10.5)
$lblTitle.AutoSize = $true
$lblTitle.Location = New-Object System.Drawing.Point(16, 13)
$header.Controls.Add($lblTitle)

$txt = New-Object System.Windows.Forms.TextBox
$txt.Multiline = $true
$txt.ReadOnly = $true
$txt.BorderStyle = 'None'
$txt.BackColor = [System.Drawing.Color]::FromArgb(249, 248, 246)
$txt.ForeColor = [System.Drawing.Color]::FromArgb(31, 41, 55)
$txt.Location = New-Object System.Drawing.Point(20, 64)
$txt.Size = New-Object System.Drawing.Size(505, 165)
$txt.Text = $data.mensagem
$txt.TabStop = $false
$form.Controls.Add($txt)

$btnForcar = New-Object System.Windows.Forms.Button
$btnForcar.Text = 'Abrir mesmo assim (forçar)'
$btnForcar.Size = New-Object System.Drawing.Size(210, 36)
$btnForcar.Location = New-Object System.Drawing.Point(20, 238)
$btnForcar.BackColor = [System.Drawing.Color]::FromArgb(163, 92, 92)
$btnForcar.ForeColor = [System.Drawing.Color]::White
$btnForcar.FlatStyle = 'Flat'
$btnForcar.FlatAppearance.BorderSize = 0
$btnForcar.Add_Click({ $script:choice = 'forcar'; $form.Close() })
$form.Controls.Add($btnForcar)

$btnCancelar = New-Object System.Windows.Forms.Button
$btnCancelar.Text = 'Cancelar'
$btnCancelar.Size = New-Object System.Drawing.Size(130, 36)
$btnCancelar.Location = New-Object System.Drawing.Point(395, 238)
$btnCancelar.BackColor = [System.Drawing.Color]::FromArgb(45, 42, 38)
$btnCancelar.ForeColor = [System.Drawing.Color]::White
$btnCancelar.FlatStyle = 'Flat'
$btnCancelar.FlatAppearance.BorderSize = 0
$btnCancelar.Add_Click({ $script:choice = 'cancelar'; $form.Close() })
$form.Controls.Add($btnCancelar)

$form.AcceptButton = $btnCancelar
$form.CancelButton = $btnCancelar
$form.Add_Shown({ $form.Activate(); $btnCancelar.Focus() })
[void]$form.ShowDialog()
Write-Output $script:choice
`;

  return executarPowerShellDialogo(ps, { mensagem }) || 'cancelar';
}

/**
 * Diálogo de conflito quando `local.sync_seq > drive.sync_seq`.
 * Exibe `sync_seq`, máquina, último envio e data de ambos os arquivos.
 */
export function mostrarDialogoConflito(localMeta, driveMeta) {
  const localTexto = [
    `Versão (sync_seq): #${localMeta?.sync_seq ?? 0}`,
    `Máquina: ${localMeta?.sync_ultima_maquina || 'Desconhecida'}`,
    `Último envio: ${formatarDataBr(localMeta?.sync_ultimo_envio)}`,
    `Modificado em: ${formatarDataBr(localMeta?.modificado_em)}`,
  ].join('\r\n');

  const driveTexto = [
    `Versão (sync_seq): #${driveMeta?.sync_seq ?? 0}`,
    `Máquina: ${driveMeta?.sync_ultima_maquina || 'Desconhecida'}`,
    `Último envio: ${formatarDataBr(driveMeta?.sync_ultimo_envio)}`,
    `Modificado em: ${formatarDataBr(driveMeta?.modificado_em)}`,
  ].join('\r\n');

  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$data = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:DIALOG_PAYLOAD_B64)) | ConvertFrom-Json
$script:choice = 'cancelar'

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Conflito de Sincronização'
$form.Size = New-Object System.Drawing.Size(640, 395)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(249, 248, 246)
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)

$header = New-Object System.Windows.Forms.Panel
$header.Dock = 'Top'
$header.Height = 48
$header.BackColor = [System.Drawing.Color]::FromArgb(45, 42, 38)
$form.Controls.Add($header)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = 'PRO FINANCES  |  Cópia Local Mais Nova que o Google Drive'
$lblTitle.ForeColor = [System.Drawing.Color]::White
$lblTitle.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 10.5)
$lblTitle.AutoSize = $true
$lblTitle.Location = New-Object System.Drawing.Point(16, 13)
$header.Controls.Add($lblTitle)

$intro = New-Object System.Windows.Forms.Label
$intro.Text = 'A cópia salva neste computador possui alterações mais recentes (ex.: uso sem internet) que ainda não foram enviadas ao Google Drive. Escolha qual versão deseja usar:'
$intro.Location = New-Object System.Drawing.Point(20, 62)
$intro.Size = New-Object System.Drawing.Size(585, 42)
$intro.ForeColor = [System.Drawing.Color]::FromArgb(55, 65, 81)
$form.Controls.Add($intro)

$grpLocal = New-Object System.Windows.Forms.GroupBox
$grpLocal.Text = ' Cópia Local (este computador) '
$grpLocal.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 9.5)
$grpLocal.Location = New-Object System.Drawing.Point(20, 112)
$grpLocal.Size = New-Object System.Drawing.Size(285, 135)
$form.Controls.Add($grpLocal)

$lblLocal = New-Object System.Windows.Forms.Label
$lblLocal.Text = $data.localTexto
$lblLocal.Font = New-Object System.Drawing.Font('Segoe UI', 9)
$lblLocal.Location = New-Object System.Drawing.Point(12, 26)
$lblLocal.Size = New-Object System.Drawing.Size(260, 100)
$grpLocal.Controls.Add($lblLocal)

$grpDrive = New-Object System.Windows.Forms.GroupBox
$grpDrive.Text = ' Cópia no Google Drive '
$grpDrive.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 9.5)
$grpDrive.Location = New-Object System.Drawing.Point(320, 112)
$grpDrive.Size = New-Object System.Drawing.Size(285, 135)
$form.Controls.Add($grpDrive)

$lblDrive = New-Object System.Windows.Forms.Label
$lblDrive.Text = $data.driveTexto
$lblDrive.Font = New-Object System.Drawing.Font('Segoe UI', 9)
$lblDrive.Location = New-Object System.Drawing.Point(12, 26)
$lblDrive.Size = New-Object System.Drawing.Size(260, 100)
$grpDrive.Controls.Add($lblDrive)

$nota = New-Object System.Windows.Forms.Label
$nota.Text = 'Segurança: a cópia descartada será salva automaticamente antes em backups/conflito_*.db no Google Drive.'
$nota.Location = New-Object System.Drawing.Point(20, 258)
$nota.Size = New-Object System.Drawing.Size(585, 34)
$nota.ForeColor = [System.Drawing.Color]::FromArgb(107, 114, 128)
$nota.Font = New-Object System.Drawing.Font('Segoe UI', 8.5)
$form.Controls.Add($nota)

$btnLocal = New-Object System.Windows.Forms.Button
$btnLocal.Text = 'Manter cópia local'
$btnLocal.Size = New-Object System.Drawing.Size(175, 38)
$btnLocal.Location = New-Object System.Drawing.Point(20, 304)
$btnLocal.BackColor = [System.Drawing.Color]::FromArgb(200, 121, 65)
$btnLocal.ForeColor = [System.Drawing.Color]::White
$btnLocal.FlatStyle = 'Flat'
$btnLocal.FlatAppearance.BorderSize = 0
$btnLocal.Add_Click({ $script:choice = 'manter_local'; $form.Close() })
$form.Controls.Add($btnLocal)

$btnDrive = New-Object System.Windows.Forms.Button
$btnDrive.Text = 'Baixar do Drive'
$btnDrive.Size = New-Object System.Drawing.Size(165, 38)
$btnDrive.Location = New-Object System.Drawing.Point(210, 304)
$btnDrive.BackColor = [System.Drawing.Color]::FromArgb(122, 139, 118)
$btnDrive.ForeColor = [System.Drawing.Color]::White
$btnDrive.FlatStyle = 'Flat'
$btnDrive.FlatAppearance.BorderSize = 0
$btnDrive.Add_Click({ $script:choice = 'baixar_drive'; $form.Close() })
$form.Controls.Add($btnDrive)

$btnCancel = New-Object System.Windows.Forms.Button
$btnCancel.Text = 'Cancelar'
$btnCancel.Size = New-Object System.Drawing.Size(120, 38)
$btnCancel.Location = New-Object System.Drawing.Point(485, 304)
$btnCancel.BackColor = [System.Drawing.Color]::FromArgb(45, 42, 38)
$btnCancel.ForeColor = [System.Drawing.Color]::White
$btnCancel.FlatStyle = 'Flat'
$btnCancel.FlatAppearance.BorderSize = 0
$btnCancel.Add_Click({ $script:choice = 'cancelar'; $form.Close() })
$form.Controls.Add($btnCancel)

$form.CancelButton = $btnCancel
$form.Add_Shown({ $form.Activate(); $btnCancel.Focus() })
[void]$form.ShowDialog()
Write-Output $script:choice
`;

  return executarPowerShellDialogo(ps, { localTexto, driveTexto }) || 'cancelar';
}
