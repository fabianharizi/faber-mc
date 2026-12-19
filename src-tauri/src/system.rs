//! Facts about the computer the app runs on.

/// Total physical memory in MB, or `None` if it can't be read (the UI then
/// falls back to a fixed limit).
pub fn total_memory_mb() -> Option<u64> {
    imp::total_memory_mb()
}

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    pub fn total_memory_mb() -> Option<u64> {
        // SAFETY: a zeroed MEMORYSTATUSEX with `dwLength` set is what the API
        // expects; it only writes into the struct we pass.
        unsafe {
            let mut status: MEMORYSTATUSEX = std::mem::zeroed();
            status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
            (GlobalMemoryStatusEx(&mut status) != 0).then_some(status.ullTotalPhys / 1024 / 1024)
        }
    }
}

#[cfg(target_os = "linux")]
mod imp {
    pub fn total_memory_mb() -> Option<u64> {
        // A line like `MemTotal:       16314064 kB`.
        let meminfo = std::fs::read_to_string("/proc/meminfo").ok()?;
        let line = meminfo.lines().find(|l| l.starts_with("MemTotal:"))?;
        let kb: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
        Some(kb / 1024)
    }
}

// TODO(Step 6): macOS via `sysctl hw.memsize`.
#[cfg(not(any(windows, target_os = "linux")))]
mod imp {
    pub fn total_memory_mb() -> Option<u64> {
        None
    }
}
