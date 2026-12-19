# Process-snapshot helper for relay/lib/procs.js.
# For every line on stdin, prints "pid|ppid|exe|cpu100ns" per process, then "<<END>>".
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class AwProcs {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PROCESSENTRY32W {
    public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID;
    public uint th32ModuleID; public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase;
    public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr h, ref PROCESSENTRY32W e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr h, ref PROCESSENTRY32W e);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long c, out long x, out long k, out long u);
  public static string Dump() {
    StringBuilder sb = new StringBuilder();
    IntPtr snap = CreateToolhelp32Snapshot(2, 0);
    PROCESSENTRY32W e = new PROCESSENTRY32W();
    e.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
    if (Process32FirstW(snap, ref e)) {
      do {
        long cpu = 0;
        IntPtr h = OpenProcess(0x1000, false, e.th32ProcessID); // PROCESS_QUERY_LIMITED_INFORMATION
        if (h != IntPtr.Zero) {
          long c, x, k, u;
          if (GetProcessTimes(h, out c, out x, out k, out u)) cpu = k + u;
          CloseHandle(h);
        }
        sb.Append(e.th32ProcessID).Append('|').Append(e.th32ParentProcessID).Append('|').Append(e.szExeFile).Append('|').Append(cpu).Append('\n');
      } while (Process32NextW(snap, ref e));
    }
    CloseHandle(snap);
    return sb.ToString();
  }
}
'@
while ($null -ne ($l = [Console]::In.ReadLine())) {
  [Console]::Out.Write([AwProcs]::Dump())
  [Console]::Out.WriteLine('<<END>>')
  [Console]::Out.Flush()
}
