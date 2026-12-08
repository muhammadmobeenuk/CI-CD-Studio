# Read-only local telemetry. No elevation, network requests, VM state changes or repository access.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$out = [ordered]@{ drive = $null; vm = $null; switchTraffic = $null; driveState = 'unavailable'; vmState = 'unavailable'; networkState = 'unavailable' }
try {
    $d = Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DeviceID='D:'" -ErrorAction Stop
    if ($null -ne $d -and $d.Size -gt 0) {
        $out.drive = @{ totalBytes = [double]$d.Size; freeBytes = [double]$d.FreeSpace }
        $out.driveState = 'observed'
    }
} catch {}
try {
    $vm = Get-VM -Name 'repx-ci-vm' -ErrorAction Stop
    $out.vm = @{ state = [string]$vm.State; cpuPercent = $null; assignedBytes = [double]$vm.MemoryAssigned; demandBytes = $null; processors = [int]$vm.ProcessorCount; uptimeSeconds = [double]$vm.Uptime.TotalSeconds; diskFileBytes = $null }
    if ($vm.State -eq 'Running') {
        $out.vm.cpuPercent = [double]$vm.CPUUsage
        if ($null -ne $vm.MemoryDemand) { $out.vm.demandBytes = [double]$vm.MemoryDemand }
    }
    # VHDX file size, not guest filesystem usage. Restrict the path to the known VM root.
    $root = 'D:\WorkStation\RepX-CI-Runner\'
    $drives = @(Get-VMHardDiskDrive -VMName 'repx-ci-vm' -ErrorAction Stop)
    $sum = 0.0; $count = 0
    foreach ($hd in $drives) {
        if ($hd.Path -and ([IO.Path]::GetFullPath($hd.Path)).StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) {
            $sum += [double](Get-Item -LiteralPath $hd.Path -ErrorAction Stop).Length; $count++
        }
    }
    if ($count -gt 0) { $out.vm.diskFileBytes = $sum }
    $out.vmState = 'observed'
} catch { if ($null -ne $out.vm) { $out.vmState = 'partial' } }
try {
    $n = Get-NetAdapterStatistics -Name 'vEthernet (Default Switch)' -ErrorAction Stop
    $out.switchTraffic = @{ receivedBytes = [double]$n.ReceivedBytes; sentBytes = [double]$n.SentBytes }
    $out.networkState = 'observed'
} catch {}
$out | ConvertTo-Json -Depth 5 -Compress
