//! Windows release engine. The desktop owns both the listening port and the child tree.
use socket2::{Domain, Socket, Type};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    mem::size_of,
    net::{Ipv4Addr, SocketAddr, TcpStream},
    os::windows::{
        fs::OpenOptionsExt,
        io::{AsRawHandle, AsRawSocket, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::Path,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;
use windows_sys::Win32::{
    Foundation::ERROR_SHARING_VIOLATION,
    Networking::WinSock::{
        setsockopt, WSADuplicateSocketW, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, WSAPROTOCOL_INFOW,
    },
    System::{JobObjects::*, Threading::CREATE_NO_WINDOW},
    UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR},
};

pub fn show_error(message: &str) {
    let wide: Vec<_> = message.encode_utf16().chain([0]).collect();
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide.as_ptr(),
            windows_sys::w!("OmniToolbox"),
            MB_ICONERROR,
        )
    };
}

pub fn start_desktop(app: &tauri::App) -> Result<Option<Engine>, Box<dyn std::error::Error>> {
    let root = app.path().resource_dir()?.join("engine");
    // Keep user outputs separate from both NSIS's install path and WebView's resettable data.
    let data = app.path().local_data_dir()?.join("OmniToolboxData");
    let Some(engine) = Engine::start(&root, &data, Duration::from_secs(45))? else {
        return Ok(None);
    };
    app.manage(super::EngineSession(Some((
        engine.token.clone(),
        engine.port,
    ))));
    Ok(Some(engine))
}

fn private_job() -> io::Result<OwnedHandle> {
    // Unnamed, non-inheritable. Only this handle controls our own child processes.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
}

fn reserve_loopback() -> io::Result<Socket> {
    let socket = Socket::new(Domain::IPV4, Type::STREAM, None)?;
    let exclusive: i32 = 1;
    let result = unsafe {
        setsockopt(
            socket.as_raw_socket() as _,
            SOL_SOCKET,
            SO_EXCLUSIVEADDRUSE,
            (&raw const exclusive).cast(),
            size_of::<i32>() as i32,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    socket.bind(&SocketAddr::from((Ipv4Addr::LOCALHOST, 0)).into())?;
    Ok(socket)
}

fn bootstrap(child: &mut Child, socket: &Socket, key: &[u8; 32]) -> io::Result<()> {
    // Only the nominated child can open this Winsock descriptor with socket.fromshare.
    // Keep the original socket bound even if the child crashes. Never probe a free port.
    let mut info = WSAPROTOCOL_INFOW::default();
    let result = unsafe { WSADuplicateSocketW(socket.as_raw_socket() as _, child.id(), &mut info) };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    let bytes = unsafe {
        std::slice::from_raw_parts(
            (&raw const info).cast::<u8>(),
            size_of::<WSAPROTOCOL_INFOW>(),
        )
    };
    let pipe = child
        .stdin
        .as_mut()
        .ok_or_else(|| io::Error::other("引擎启动管道不可用"))?;
    pipe.write_all(key)?;
    pipe.write_all(&(bytes.len() as u32).to_le_bytes())?;
    pipe.write_all(bytes)
}

pub struct Engine {
    child: Child,
    token: String,
    port: u16,
    job: OwnedHandle,
    socket: Socket,
    _lock: File,
}

impl Engine {
    fn start(root: &Path, data: &Path, timeout: Duration) -> io::Result<Option<Self>> {
        fs::create_dir_all(data)?;
        let lock = match OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .share_mode(0)
            .open(data.join("desktop.lock"))
        {
            Ok(file) => file,
            Err(err) if err.raw_os_error() == Some(ERROR_SHARING_VIOLATION as i32) => {
                return Ok(None)
            }
            Err(err) => return Err(err),
        };
        let workspace = data.join("workspace");
        let temp = workspace.join("temp");
        fs::create_dir_all(&temp)?;
        let mut key = [0u8; 32];
        getrandom::fill(&mut key).map_err(|_| io::Error::other("无法生成会话凭据"))?;
        let job = private_job()?;
        let socket = reserve_loopback()?;
        let port = socket.local_addr()?.as_socket_ipv4().unwrap().port();
        let mut cmd = Command::new(root.join("python.exe"));
        // The developer's environment must not select a release port, session, or output path.
        for (name, _) in std::env::vars_os() {
            if name
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("OMNI_")
            {
                cmd.env_remove(name);
            }
        }
        let child = cmd
            .args(["-I", "-B", "-X", "utf8", "-m", "app.desktop"])
            .current_dir(root)
            .env("OMNI_WORKSPACE_DIR", workspace)
            .env("TEMP", &temp)
            .env("TMP", &temp)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        let mut owner = Self {
            child,
            token: key.iter().map(|b| format!("{b:02x}")).collect(),
            port,
            job,
            socket,
            _lock: lock,
        };
        // Child first blocks on stdin. No work is permitted until supervision succeeds.
        if unsafe {
            AssignProcessToJobObject(owner.job.as_raw_handle(), owner.child.as_raw_handle())
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        bootstrap(&mut owner.child, &owner.socket, &key)?;
        owner.wait_ready(timeout)?;
        Ok(Some(owner))
    }

    pub fn exited(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }

    fn wait_ready(&mut self, timeout: Duration) -> io::Result<()> {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if let Some(status) = self.child.try_wait()? {
                return Err(io::Error::other(format!("引擎启动失败 ({status})")));
            }
            if self.probe(deadline).unwrap_or(false) && !self.exited() {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(80));
        }
        Err(io::Error::new(io::ErrorKind::TimedOut, "本地引擎启动超时"))
    }

    fn probe(&self, deadline: Instant) -> io::Result<bool> {
        let remaining = || deadline.saturating_duration_since(Instant::now());
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));
        let mut stream =
            TcpStream::connect_timeout(&addr, remaining().min(Duration::from_millis(350)))?;
        stream.set_write_timeout(Some(remaining()))?;
        write!(stream, "GET /api/v1/health HTTP/1.1\r\nHost: {addr}\r\nX-Omni-Session: {}\r\nConnection: close\r\n\r\n", self.token)?;
        let mut response = Vec::new();
        let mut buf = [0; 2048];
        while response.len() < 65536 {
            stream.set_read_timeout(Some(remaining()))?;
            let size = stream.read(&mut buf)?;
            if size == 0 {
                break;
            }
            response.extend_from_slice(&buf[..size]);
        }
        let Ok(reply) = std::str::from_utf8(&response) else {
            return Ok(false);
        };
        let Some((head, body)) = reply.split_once("\r\n\r\n") else {
            return Ok(false);
        };
        Ok(head.starts_with("HTTP/1.1 200 ")
            && serde_json::from_str::<serde_json::Value>(body).is_ok_and(|v| v["status"] == "ok"))
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        // EOF asks uvicorn and the queue to shut down. Only the owned process handle
        // and the private job are used for forced cleanup, never a name or PID scan.
        drop(self.child.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(3);
        while !self.exited() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(40));
        }
        if !self.exited() {
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::io::AsHandle;
    use windows_sys::Win32::{Foundation::WAIT_OBJECT_0, System::Threading::WaitForSingleObject};

    #[test]
    fn loopback_is_reserved_exclusively() {
        let first = reserve_loopback().unwrap();
        let address = first.local_addr().unwrap();
        let second = Socket::new(Domain::IPV4, Type::STREAM, None).unwrap();
        second.set_reuse_address(true).unwrap();
        assert!(second.bind(&address).is_err());
    }

    #[test]
    #[ignore = "requires OMNI_TEST_ENGINE pointing to a staged or extracted runtime"]
    fn packaged_engine_lifecycle() {
        let path = std::env::var_os("OMNI_TEST_ENGINE").unwrap();
        let root = Path::new(&path);
        let data = root
            .parent()
            .unwrap()
            .join(format!("隔离 lifecycle-{}", std::process::id()));
        fs::create_dir(&data).unwrap();
        let sentinel = data.join("preserve.txt");
        fs::write(&sentinel, "existing").unwrap();
        assert!(matches!(Engine::start(root, &data, Duration::ZERO),
            Err(err) if err.kind() == io::ErrorKind::TimedOut));
        let timeout = Duration::from_secs(45);
        let mut first = Engine::start(root, &data, timeout).unwrap().unwrap();
        assert!(data.join("workspace/outputs").is_dir());
        assert!(Engine::start(root, &data, timeout).unwrap().is_none());
        let token = std::mem::replace(&mut first.token, String::from("wrong"));
        assert!(!first
            .probe(Instant::now() + Duration::from_secs(3))
            .unwrap());
        let handle = first.child.as_handle().try_clone_to_owned().unwrap();
        drop(first);
        assert_eq!(
            unsafe { WaitForSingleObject(handle.as_raw_handle(), 1000) },
            WAIT_OBJECT_0
        );
        let mut second = Engine::start(root, &data, timeout).unwrap().unwrap();
        assert!(second.token != token);
        second.child.kill().unwrap();
        second.child.wait().unwrap();
        assert!(second.exited());
        assert!(std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, second.port)).is_err());
        drop(second);
        assert_eq!(fs::read_to_string(&sentinel).unwrap(), "existing");
    }
}
