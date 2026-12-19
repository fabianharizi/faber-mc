//! Orphan protection: if the app itself crashes or is killed, the Minecraft
//! servers it started must not keep running in the background.
//!
//! - **Windows:** all servers are put in a *Job Object* with "kill on close".
//!   Windows closes our handle to the job when our process dies, for any
//!   reason, and then ends every process in it.
//! - **Linux:** each server asks the kernel to send it SIGTERM when its parent
//!   dies (`PR_SET_PDEATHSIG`). Java treats SIGTERM like `stop`, so the
//!   world is even saved.
//! - **macOS:** no equivalent built in; handled in Step 6 together with the
//!   rest of the macOS work.
//!
//! On a normal quit the app stops servers properly (see `ServerManager::stop_all`);
//! this module is only the safety net.

use tokio::process::{Child, Command};

/// Call before spawning.
pub fn configure(cmd: &mut Command) {
    imp::configure(cmd);
}

/// Call right after spawning.
pub fn attach(child: &Child) {
    imp::attach(child);
}

#[cfg(windows)]
mod imp {
    use std::sync::OnceLock;

    use tokio::process::{Child, Command};
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };

    /// A raw Windows handle. Rust doesn't know whether a raw pointer is safe
    /// to share between threads, so we promise it explicitly with `unsafe
    /// impl`: a job handle is just an ID the OS gives us, so sharing it is fine.
    struct Job(HANDLE);
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    /// One job for the whole app, created on first use. Never closed on
    /// purpose: Windows closes it when our process ends, which is the point.
    fn job() -> Option<&'static Job> {
        static JOB: OnceLock<Option<Job>> = OnceLock::new();
        JOB.get_or_init(|| {
            // `unsafe`: calling the Windows C API. We check every return value.
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const core::ffi::c_void,
                    std::mem::size_of_val(&info) as u32,
                );
                (ok != 0).then_some(Job(handle))
            }
        })
        .as_ref()
    }

    pub fn configure(_cmd: &mut Command) {}

    pub fn attach(child: &Child) {
        if let (Some(job), Some(process)) = (job(), child.raw_handle()) {
            let ok = unsafe { AssignProcessToJobObject(job.0, process as HANDLE) };
            if ok == 0 {
                eprintln!("warning: could not add server process to the job object");
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use tokio::process::{Child, Command};

    pub fn configure(cmd: &mut Command) {
        // `pre_exec` runs in the new process just before Java starts.
        // `unsafe` because only a few system calls are allowed at that point;
        // `prctl` is one of them.
        unsafe {
            cmd.pre_exec(|| {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }

    pub fn attach(_child: &Child) {}
}

#[cfg(not(any(windows, target_os = "linux")))]
mod imp {
    use tokio::process::{Child, Command};

    // TODO(Step 6): macOS has no parent-death signal; needs a small watchdog.
    pub fn configure(_cmd: &mut Command) {}
    pub fn attach(_child: &Child) {}
}
