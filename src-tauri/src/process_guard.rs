//! Orphan protection: if the app itself crashes or is killed, the Minecraft
//! servers it started must not keep running in the background.
//!
//! - **Windows:** all servers are put in a *Job Object* with "kill on close".
//!   Windows closes our handle to the job when our process dies, for any
//!   reason, and then ends every process in it.
//! - **Linux:** each server asks the kernel to send it SIGTERM when its parent
//!   dies (`PR_SET_PDEATHSIG`). Java treats SIGTERM like `stop`, so the
//!   world is even saved.
//! - **macOS:** there's no parent-death signal, so each server gets a tiny
//!   watchdog: a shell loop that checks once a second whether the app is
//!   still alive, and sends the server SIGTERM if it isn't. It ends by itself
//!   when the server does. Being a separate process, it outlives a crash.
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
                log::warn!("could not add server process to the job object");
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

#[cfg(all(unix, not(target_os = "linux")))]
mod imp {
    use std::process::Stdio;

    use tokio::process::{Child, Command};

    /// `$1` = the app's process id, `$2` = the server's. `kill -0` only
    /// checks that a process exists.
    const WATCHDOG: &str = r#"while kill -0 "$1" 2>/dev/null; do
  kill -0 "$2" 2>/dev/null || exit 0
  sleep 1
done
kill -TERM "$2" 2>/dev/null"#;

    pub fn configure(_cmd: &mut Command) {}

    pub fn attach(child: &Child) {
        let Some(server) = child.id() else {
            return;
        };
        let spawned = std::process::Command::new("/bin/sh")
            .args(["-c", WATCHDOG, "faber-watchdog"])
            .arg(std::process::id().to_string())
            .arg(server.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        match spawned {
            // Wait for it on a thread, so it doesn't linger as a zombie
            // after it exits while the app still runs.
            Ok(mut watchdog) => {
                std::thread::spawn(move || watchdog.wait());
            }
            Err(e) => log::warn!("could not start the server watchdog: {e}"),
        }
    }
}

#[cfg(not(any(windows, unix)))]
mod imp {
    use tokio::process::{Child, Command};

    pub fn configure(_cmd: &mut Command) {}
    pub fn attach(_child: &Child) {}
}
