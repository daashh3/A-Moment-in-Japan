param(
    [string]$ListenAddress,
    [switch]$NoOpen,
    [switch]$QuestUsb
)

$ErrorActionPreference = 'Stop'

if ($QuestUsb) {
    if ($ListenAddress -and $ListenAddress -ne '127.0.0.1') {
        throw '-QuestUsb uses 127.0.0.1.'
    }
    $ListenAddress = '127.0.0.1'
    $adbCommand = Get-Command adb.exe -CommandType Application -ErrorAction SilentlyContinue
    $adbPath = if ($adbCommand) { $adbCommand.Source } else {
        Join-Path $env:ProgramFiles 'Meta VR Developer Hub\resources\bin\adb.exe'
    }
    if (-not (Test-Path -LiteralPath $adbPath -PathType Leaf)) {
        throw 'Install Android Platform Tools or Meta VR Developer Hub to use -QuestUsb.'
    }
}

if (-not $ListenAddress) {
    $lanAddresses = foreach ($adapter in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
        if ($adapter.OperationalStatus -ne 'Up' -or $adapter.NetworkInterfaceType -notin @('Wireless80211', 'Ethernet')) { continue }
        $properties = $adapter.GetIPProperties()
        if (-not ($properties.GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' })) { continue }
        foreach ($entry in $properties.UnicastAddresses) {
            $address = $entry.Address.IPAddressToString
            if ($address -match '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)') {
                [pscustomobject]@{ Address = $address; WiFi = ($adapter.NetworkInterfaceType -eq 'Wireless80211') }
            }
        }
    }
    $selected = $lanAddresses | Sort-Object WiFi -Descending | Select-Object -First 1
    $ListenAddress = if ($selected) { $selected.Address } else { '127.0.0.1' }
}

$parsedAddress = $null
if (-not [System.Net.IPAddress]::TryParse($ListenAddress, [ref]$parsedAddress) -or
    $parsedAddress.AddressFamily -ne 'InterNetwork' -or $parsedAddress.IPAddressToString -ne $ListenAddress -or
    ($ListenAddress -ne '127.0.0.1' -and $ListenAddress -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)')) {
    throw 'Use 127.0.0.1 or this computer''s private IPv4 address.'
}

$exhibitUrl = "http://${ListenAddress}:8001/"

function Test-Exhibit([string]$Url) {
    try {
        $request = [System.Net.WebRequest]::Create($Url)
        $request.Proxy = $null
        $request.Timeout = 800
        $request.ReadWriteTimeout = 800
        $response = $request.GetResponse()
        try {
            $reader = [System.IO.StreamReader]::new($response.GetResponseStream())
            try { return $reader.ReadToEnd().Contains('A Moment in Japan') }
            finally { $reader.Dispose() }
        }
        finally { $response.Dispose() }
    }
    catch [System.Net.WebException] { return $false }
}

function Open-Exhibit {
    if ($QuestUsb) {
        & $adbPath -d reverse tcp:8001 tcp:8001
        if ($LASTEXITCODE -ne 0) {
            throw 'Connect the Quest with USB, enable Developer Mode, then allow USB debugging inside the headset.'
        }
        Write-Host 'On the headset, open http://localhost:8001/ in Quest Browser, then select Enter VR.'
    } elseif (-not $NoOpen) {
        Start-Process -FilePath $exhibitUrl
    }
}

if (Test-Exhibit $exhibitUrl) {
    Write-Host "The exhibit is already running at $exhibitUrl"
    Open-Exhibit
    return
}

$nodeCommand = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) {
    $nodeCommand.Source
} else {
    Get-ChildItem -Path "$env:ProgramFiles\WindowsApps\OpenAI.CodexPrimaryRuntime.*\dependencies\node\bin\node.exe" -File -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $nodePath) { throw 'Node.js is required. Install it or run this command in the Codex terminal.' }

$serverFile = Join-Path $PSScriptRoot 'server.cjs'
$serverArguments = '"' + $serverFile + '" ' + $ListenAddress
$serverProcess = Start-Process -FilePath $nodePath -ArgumentList $serverArguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
try {
    $ready = $false
    for ($attempt = 0; $attempt -lt 24; $attempt++) {
        if ($serverProcess.HasExited) { throw "The server stopped before listening at $exhibitUrl. Check that port 8001 is available." }
        if (Test-Exhibit $exhibitUrl) { $ready = $true; break }
        Start-Sleep -Milliseconds 200
    }
    if (-not $ready) { throw "The exhibit did not respond at $exhibitUrl." }
    Write-Host "A Moment in Japan is running at $exhibitUrl"
    Write-Host 'Keep this window open. Press Ctrl+C to stop the server.'
    Open-Exhibit
    Wait-Process -InputObject $serverProcess
} finally {
    if (-not $serverProcess.HasExited) { Stop-Process -InputObject $serverProcess -ErrorAction SilentlyContinue }
    $serverProcess.Dispose()
}
