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

#[cfg(target_os = "macos")]
mod imp {
    pub fn total_memory_mb() -> Option<u64> {
        let mut bytes: u64 = 0;
        let mut size = std::mem::size_of::<u64>();
        // SAFETY: the name is 0-terminated and `bytes`/`size` describe a
        // valid 8-byte buffer, which is what `hw.memsize` returns.
        let status = unsafe {
            libc::sysctlbyname(
                c"hw.memsize".as_ptr(),
                &mut bytes as *mut u64 as *mut libc::c_void,
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        (status == 0 && bytes > 0).then_some(bytes / 1024 / 1024)
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod imp {
    pub fn total_memory_mb() -> Option<u64> {
        None
    }
}

/// Whether the Windows taskbar is light (Settings → Personalization → Colors,
/// "Choose your default Windows mode"). The tray icon needs to contrast with it.
#[cfg(windows)]
pub fn taskbar_is_light() -> bool {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW};

    // Windows APIs take UTF-16 strings ending in a 0.
    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }
    let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
    let value = wide("SystemUsesLightTheme");
    let mut data: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    // SAFETY: the strings are 0-terminated and live through the call, and
    // `data`/`size` describe a valid 4-byte buffer.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            (&mut data as *mut u32).cast(),
            &mut size,
        )
    };
    // Missing value (older Windows 10): the taskbar was dark.
    status == 0 && data == 1
}
