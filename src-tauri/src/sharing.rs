//! Helpers for sharing a server outside playit.gg: the computer's address on
//! the local network. (Port forwarding with UPnP comes next.)

use std::net::{IpAddr, UdpSocket};

/// This computer's IPv4 address on the local network, like `192.168.1.23`.
///
/// "Connecting" a UDP socket sends nothing; it only asks the OS which network
/// interface it would use to reach the internet, and that interface's address
/// is the one other devices on the network can reach.
pub fn lan_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_unspecified() && !ip.is_loopback()).then_some(ip)
}
