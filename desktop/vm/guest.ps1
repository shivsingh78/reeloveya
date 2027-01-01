# Runs in the test computer only: installs Reeloveya as a person would, tests the installed app, removes it again.
$ErrorActionPreference = 'Continue'
$disc = (Get-Volume -FileSystemLabel TESTFILES).DriveLetter + ':'
$t = 'C:\test'; New-Item -ItemType Directory -Force $t | Out-Null
$lines = [System.Collections.ArrayList]@()
function Send($file, $name) { try { Invoke-WebRequest -UseBasicParsing -Method Put -InFile $file -Uri "http://10.0.2.100/$name" | Out-Null } catch {} }
function Say($text) { [void]$lines.Add("$(Get-Date -Format s) $text"); $lines | Set-Content -Encoding utf8 "$t\install.txt"; Send "$t\install.txt" 'install.txt' }
function Check($ok, $name) { Say "$(if ($ok) { 'PASS' } else { 'FAIL' })  $name" }
$os = Get-CimInstance Win32_OperatingSystem
Say "$($os.Caption) $($os.Version), $([int]($os.TotalVisibleMemorySize / 1024)) MB"
Say "Smart App Control state: $((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState) (0 off, 1 on, 2 evaluating)"
Check (-not (Get-Command node, python, ffmpeg, wsl.exe -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*WindowsApps*' -and $_.Name -ne 'wsl.exe' })) 'this Windows has no Node, Python or FFmpeg'
$setup = Get-ChildItem "$disc\test\Reeloveya-Setup-*.exe" | Select-Object -First 1
Check ((Get-FileHash $setup.FullName).Hash -eq (Get-Content "$disc\test\sha256.txt").Trim()) 'the installer arrived with its checksum'
$app = "$env:LOCALAPPDATA\Programs\Reeloveya"; $exe = "$app\Reeloveya.exe"
$w = Measure-Command { try { Start-Process $setup.FullName -ArgumentList '/S' -Wait } catch { Say "FAIL  the installer could not start: $($_.Exception.Message)" } }
Check (Test-Path $exe) "it installs without an administrator's question, $([int]$w.TotalSeconds) s"
$entry = { Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -like 'Reeloveya*' }
Check ((& $entry) -and (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Reeloveya.lnk")) 'it is in the list of apps and in the Start menu'
# A plain start, as from the Start menu.
$p = Start-Process $exe -PassThru; Start-Sleep 25
Check ((Get-Process -Id $p.Id -ErrorAction SilentlyContinue).MainWindowTitle -and (Test-Path "$env:LOCALAPPDATA\Reeloveya\running.json")) 'a plain start opens the window and its service'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $i.Save("$t\window.png"); Send "$t\window.png" 'window.png'
taskkill.exe /PID $p.Id | Out-Null; Start-Sleep 5
Check (-not (Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "$app\*" })) 'closing it leaves nothing running'
# The whole acceptance test, on the installed app.
Copy-Item -Recurse "$disc\test\accept" "$t\accept"; Copy-Item "$app\resources\bin\node.exe" "$t\node.exe"; New-Item -ItemType Directory "$t\run" | Out-Null
& "$t\node.exe" "$t\accept\test-windows.mjs" $app "$t\run" --real *> "$t\acceptance.txt"
Send "$t\acceptance.txt" 'acceptance.txt'
Get-ChildItem "$t\run\shots\*.png" -ErrorAction SilentlyContinue | ForEach-Object { Send $_.FullName $_.Name }
Send "$t\run\home\logs\reeloveya.log" 'reeloveya.log'
# Removing.
$work = "$env:USERPROFILE\Reeloveya"; $before = (Get-ChildItem -Recurse -File $work).Count
Start-Process "$app\Uninstall Reeloveya.exe" -ArgumentList '/S' -Wait; Start-Sleep 15
Check (-not (Test-Path $exe) -and -not (& $entry)) 'it can be removed'
Check ($before -gt 0 -and (Get-ChildItem -Recurse -File $work).Count -eq $before) 'the work folder stays as it was'
Say 'END'
Stop-Computer -Force
