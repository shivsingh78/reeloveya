$root = $args[0] # the folder of the app
$f = Get-ChildItem $root -Recurse -File -Include *.exe, *.dll, *.pyd, *.node
$f | ForEach-Object { $s = Get-AuthenticodeSignature $_.FullName; [pscustomobject]@{ State = "$($s.Status)"; By = ($s.SignerCertificate.Subject -split ',')[0]; File = $_.FullName.Substring($root.Length + 1) } } | Group-Object State, By | ForEach-Object { "$($_.Count)  $($_.Name)  e.g. $(($_.Group | Select-Object -First 4).File -join ' | ')" }
