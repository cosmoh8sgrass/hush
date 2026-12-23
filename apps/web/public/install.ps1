# Installs Hush, night mode for the Snapmaker U1, on Windows, for you only. In PowerShell:
#
#   irm https://u1-hush.cosmocodm2518.workers.dev/install.ps1 | iex
#
# It downloads hush-windows-x64.exe from the newest release on GitHub, checks it against the
# release's SHA256SUMS, puts it into %LOCALAPPDATA%\Programs\Hush as hush.exe and adds that folder
# to your own PATH. It needs no administrator rights and changes nothing else.
# Run it again to update. To take it all out again:
#
#   & ([scriptblock]::Create((irm https://u1-hush.cosmocodm2518.workers.dev/install.ps1))) -Remove
#
# Set before running, if you need to:
#   $env:HUSH_VERSION    a certain release, such as 0.2.0
#   $env:HUSH_FOLDER     another folder
#   $env:HUSH_DOWNLOADS  another place with the releases, laid out as on GitHub

param([switch]$Remove)

# In a block of its own, so that nothing of this stays behind in your PowerShell window.
& {
  param([bool]$Remove)
  $ErrorActionPreference = 'Stop'
  # The progress bar of Windows PowerShell makes a download many times slower.
  $ProgressPreference = 'SilentlyContinue'

  $releases = if ($env:HUSH_DOWNLOADS) { $env:HUSH_DOWNLOADS.TrimEnd('/') } else { 'https://github.com/cosmoh8sgrass/u1-hush/releases' }
  $from = if ($env:HUSH_VERSION) { "$releases/download/v$($env:HUSH_VERSION -replace '^v')" } else { "$releases/latest/download" }
  $folder = if ($env:HUSH_FOLDER) { [IO.Path]::GetFullPath($env:HUSH_FOLDER) } else { Join-Path $env:LOCALAPPDATA 'Programs\Hush' }
  # A test names a key of its own, so that it leaves the PATH of whoever runs it alone.
  $key = if ($env:HUSH_PATH_KEY) { $env:HUSH_PATH_KEY } else { 'HKCU:\Environment' }
  $file = 'hush-windows-x64.exe'
  $program = Join-Path $folder 'hush.exe'
  # On the same drive as the program, so that putting it in place is a rename and never half a file.
  $work = Join-Path $folder "hush-$([guid]::NewGuid().ToString('N'))"

  function Same([string]$one, [string]$other) { $one.TrimEnd('\') -eq $other.TrimEnd('\') }

  # The PATH as it is written, because the usual way to read it replaces every %NAME% in it for good.
  function Edit-Path([scriptblock]$change) {
    $item = Get-Item $key
    $before = [string]$item.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    $kind = if ($item.GetValueNames() -contains 'Path') { $item.GetValueKind('Path') } else { 'ExpandString' }
    $after = & $change $before
    if ($after -ceq $before) { return }
    Set-ItemProperty -Path $key -Name Path -Value $after -Type $kind
    # Setting any variable this way tells the running programs to read the PATH again. This one does not exist.
    [Environment]::SetEnvironmentVariable('HUSH_NO_SUCH_NAME', $null, 'User')
  }

  function Get-File([string]$name, [string]$to) {
    try {
      Invoke-WebRequest -UseBasicParsing -Uri "$from/$name" -OutFile $to
    } catch {
      throw "$from/$name could not be downloaded: $($_.Exception.Message)"
    }
  }

  # A program that is running cannot be deleted or replaced, but it can be renamed. It stays as
  # hush.old-1a2b3c4d.exe until it is closed, and the next run of this script deletes it.
  function Move-Aside {
    $old = Join-Path $folder "hush.old-$([guid]::NewGuid().ToString('N').Substring(0, 8)).exe"
    if (Test-Path $program) { Move-Item $program $old }
    $old
  }
  function Clear-Folder {
    if (Test-Path $work) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
    Get-ChildItem $folder -Filter 'hush.old-*.exe' | Remove-Item -Force -ErrorAction SilentlyContinue
    if (-not (Get-ChildItem $folder -Force)) { Remove-Item $folder }
  }

  function Uninstall-Hush {
    if (-not (Test-Path $program)) { throw "there is no Hush in $folder." }
    # Its right-click menu in Explorer would point to a program that is gone. Another copy of Hush keeps its own.
    $classes = if ($env:HUSH_CLASSES) { $env:HUSH_CLASSES } else { 'HKCU\Software\Classes' }
    $menu = "Registry::$classes\SystemFileAssociations\.gcode\shell\Hush"
    if ((Test-Path $menu) -and (Get-Item $menu).GetValue('Icon') -eq $program) { & $program explorer remove }
    $old = Move-Aside
    Clear-Folder
    Edit-Path { param($path) @($path -split ';' | Where-Object { $_ -eq '' -or -not (Same $_ $folder) }) -join ';' }
    $env:Path = @($env:Path -split ';' | Where-Object { $_ -eq '' -or -not (Same $_ $folder) }) -join ';'
    Write-Host "Hush is gone from $folder and from your PATH."
    if (Test-Path $old) { Write-Host "It is still running somewhere, so one file stays. Close Hush and delete it: $old" }
    $settings = Join-Path $env:APPDATA 'hush'
    if (Test-Path $settings) { Write-Host "Your settings are still in $settings." }
  }

  function Install-Hush {
    if ($PSVersionTable.PSEdition -eq 'Core' -and -not $IsWindows) { throw 'this one is for Windows. Here, use: curl -fsSL https://u1-hush.cosmocodm2518.workers.dev/install.sh | sh' }
    if (-not [Environment]::Is64BitOperatingSystem) { throw "the program needs a 64-bit Windows. With Node 20 or newer, hush.mjs from $releases works too." }
    # Windows PowerShell on an older system does not offer this by itself, and GitHub takes nothing less.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    New-Item -ItemType Directory -Force $work | Out-Null
    $sums = Join-Path $work 'SHA256SUMS'
    $new = Join-Path $work 'hush.exe'
    try {
      Write-Host "Downloading Hush from $from (about 120 MB)."
      Get-File 'SHA256SUMS' $sums
      Get-File $file $new
      $listed = @(Get-Content $sums | Where-Object { $_ -match "^[0-9a-f]{64} [ *]$([regex]::Escape($file))$" })
      if ($listed.Count -ne 1) { throw "the release does not list $file, so the download cannot be checked." }
      if ((Get-FileHash $new -Algorithm SHA256).Hash -ne $listed[0].Substring(0, 64)) { throw 'the download is not the file of the release: its checksum is another one. Try again. If it stays so, do not use it, and tell us at https://github.com/cosmoh8sgrass/u1-hush/issues.' }
      $version = try { & $new version } catch { $null }
      if ($version -notmatch '^hush \d') { throw "the program does not start on this computer. With Node 20 or newer, hush.mjs from $releases may." }
      $old = Move-Aside
      try {
        Move-Item $new $program
      } catch {
        if (Test-Path $old) { Move-Item $old $program }
        throw
      }
    } finally {
      Clear-Folder
    }
    Edit-Path {
      param($path)
      if (@($path -split ';' | Where-Object { $_ -ne '' -and (Same $_ $folder) }).Count -gt 0) { $path }
      elseif ($path -eq '') { $folder }
      elseif ($path.EndsWith(';')) { "$path$folder;" }
      else { "$path;$folder" }
    }
    if (@($env:Path -split ';' | Where-Object { $_ -ne '' -and (Same $_ $folder) }).Count -eq 0) { $env:Path = "$($env:Path.TrimEnd(';'));$folder" }

    Write-Host ''
    Write-Host "$version is installed: $program"
    Write-Host 'The checksum is the one of the release. The folder is on your PATH: terminals that are open already have to be opened again.'
    Write-Host ''
    Write-Host '  hush your-print.gcode      make a sliced print quiet'
    Write-Host '  hush find                  look for the printer in your network'
    Write-Host '  hush explorer install      quiet a file with a right-click'
    Write-Host '  hush help                  everything else'
    Write-Host ''
    Write-Host 'To update, run the same line again. To take Hush out again:'
    Write-Host '  & ([scriptblock]::Create((irm https://u1-hush.cosmocodm2518.workers.dev/install.ps1))) -Remove'
  }

  try {
    if ($Remove) { Uninstall-Hush } else { Install-Hush }
    $global:LASTEXITCODE = 0
  } catch {
    Write-Host "Nothing was changed: $($_.Exception.Message)" -ForegroundColor Red
    $global:LASTEXITCODE = 1
  }
} ([bool]$Remove)

# Run as a file, a failure is told to whoever started it. Pasted into a window, "exit" would close the window.
if ($LASTEXITCODE -ne 0 -and $MyInvocation.MyCommand.Path) { exit 1 }
