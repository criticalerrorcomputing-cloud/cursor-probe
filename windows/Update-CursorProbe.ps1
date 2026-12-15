# Put this script and its .cmd launcher beside Cursor Probe's manifest.json.
# Only run on demand. No scheduled jobs, installation, or browser automation.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$repo = 'criticalerrorcomputing-cloud/cursor-probe'
$installed = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw | ConvertFrom-Json
if ($installed.name -ne 'Cursor Probe') { throw 'Run the updater from your unpacked Cursor Probe folder.' }
Write-Output "Checking for updates to Cursor Probe $($installed.version)..."
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -UserAgent 'Cursor-Probe-Updater'
if ($release.tag_name -notmatch '^v\d+\.\d+\.\d+$') { throw 'Unexpected version tag.' }
$version = $release.tag_name.Substring(1)
if ([version]$version -le [version]$installed.version) {
    Write-Output 'This folder is up to date. If Chrome shows an older version, reload the extension.'
    exit 0
}
$asset = $release.assets | Where-Object name -eq 'Cursor-Probe.zip'
if ($asset.digest -notmatch '^sha256:[0-9a-f]{64}$') { throw 'No verified release ZIP available.' }
$url = "https://github.com/$repo/releases/download/v$version/Cursor-Probe.zip"
$zip = Invoke-WebRequest -UseBasicParsing -Uri $url -UserAgent 'Cursor-Probe-Updater'
$stream = [IO.MemoryStream]::new([byte[]]$zip.Content)
$hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
if ("sha256:$hash" -ne $asset.digest) { throw 'Download checksum mismatch. No files changed.' }
$stream.Position = 0
$archive = [IO.Compression.ZipArchive]::new($stream)
$updates = @{}
$originals = @{}
try {
    foreach ($entry in $archive.Entries) {
        if (!$entry.Name) { continue }
        $name = $entry.FullName
        if ($name -notmatch '^(manifest\.json|hangar\.(css|html)|[a-z-]+\.js|icons/\d+\.png|models/[a-z-]+\.js)$' -or $entry.Length -gt 4MB) {
            throw "Unexpected file in download: $name. Use a fresh installation."
        }
        $file = Join-Path $PSScriptRoot $name
        foreach ($item in @($file, (Split-Path $file -Parent))) {
            if ((Get-Item -LiteralPath $item).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Cannot update through a link: $item"
            }
        }
        $originals[$name] = [IO.File]::ReadAllBytes($file)
        $data = [IO.MemoryStream]::new()
        $source = $entry.Open()
        try { $source.CopyTo($data); $updates[$name] = $data.ToArray() }
        finally { $source.Dispose(); $data.Dispose() }
    }
} finally { $archive.Dispose(); $stream.Dispose() }
$next = [Text.Encoding]::UTF8.GetString($updates['manifest.json']) | ConvertFrom-Json
if ($next.version -ne $version -or $next.name -ne $installed.name -or $next.manifest_version -ne 3 -or
    $next.host_permissions -or $next.content_scripts -or $next.chrome_url_overrides -or
    (Compare-Object $installed.permissions $next.permissions)) {
    throw 'Extension identity or permissions changed. Review the new release before installing.'
}
# Apply only files that already belong to this extension. Write the manifest last.
$files = @($updates.Keys | Where-Object { $_ -ne 'manifest.json' }) + 'manifest.json'
try {
    foreach ($name in $files) {
        [IO.File]::WriteAllBytes((Join-Path $PSScriptRoot $name), $updates[$name])
    }
} catch {
    foreach ($name in $files) {
        [IO.File]::WriteAllBytes((Join-Path $PSScriptRoot $name), $originals[$name])
    }
    throw
}
Write-Output "Updated to Cursor Probe $version. Click Reload extension in the popup, then refresh your website."
