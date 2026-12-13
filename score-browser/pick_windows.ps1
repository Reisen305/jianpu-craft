# 原生选择对话框（Windows）：由 native_pick.py 以独立 PowerShell 进程调用。
# 退出码：0 = 选中（路径写进 -Out 指定的文件，UTF-8 无 BOM）；1 = 取消 / 关闭；2 = 后端错误。
# 路径经临时文件回传而不是 stdout：控制台代码页（cp936 / cp932）会把日文、中文路径写坏。
param(
  [ValidateSet('file', 'dir')][string]$Kind = 'file',
  [string]$Title = '选择文件',
  [Parameter(Mandatory = $true)][string]$Out,
  [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'

function Write-Result([string]$path) {
  [IO.File]::WriteAllText($Out, $path, (New-Object System.Text.UTF8Encoding($false)))
}

if ($SelfTest) {
  # 只验证参数解析与回传编码，不弹窗（供自动测试用）
  Write-Result -path (Join-Path $env:TEMP 'jp-pick-selftest.flac')
  exit 0
}

try {
  Add-Type -AssemblyName System.Windows.Forms | Out-Null
  # 透明置顶的属主窗口：让对话框一弹出就在最前，而不是压在浏览器后面找不着。
  $owner = New-Object System.Windows.Forms.Form
  $owner.Text = 'jianpu-craft'
  $owner.ShowInTaskbar = $false
  $owner.TopMost = $true
  $owner.Opacity = 0
  $owner.Width = 1
  $owner.Height = 1
  $owner.StartPosition = 'CenterScreen'
  $owner.Show()

  if ($Kind -eq 'dir') {
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = $Title
    $dlg.ShowNewFolderButton = $true
    # UseDescriptionForTitle 只在 .NET 5+ 有；powershell.exe（.NET Framework 4.x）上没有这个属性，
    # 硬设会抛「property cannot be found」，整个目录选择直接失败。
    if ($dlg.PSObject.Properties.Name -contains 'UseDescriptionForTitle') {
      $dlg.UseDescriptionForTitle = $true
    }
    $result = $dlg.ShowDialog($owner)
    $picked = $dlg.SelectedPath
  } else {
    $dlg = New-Object System.Windows.Forms.OpenFileDialog
    $dlg.Title = $Title
    $dlg.Multiselect = $false
    $dlg.CheckFileExists = $true
    $dlg.RestoreDirectory = $false
    $dlg.AutoUpgradeEnabled = $true   # Vista 风格系统对话框（IFileDialog）
    $dlg.Filter = '音频文件|*.mp3;*.flac;*.wav;*.m4a;*.ogg;*.opus;*.aac;*.wma;*.ape|所有文件|*.*'
    $dlg.FilterIndex = 1
    $result = $dlg.ShowDialog($owner)
    $picked = $dlg.FileName
  }
  $owner.Close()

  if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $picked) {
    Write-Result -path $picked
    exit 0
  }
  exit 1
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 2
}
