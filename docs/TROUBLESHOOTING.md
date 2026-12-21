# Troubleshooting

If none of this helps, open **Settings → About → Export logs** and attach the file to a bug report. It holds no passwords or keys.

## Friends can't join

**First, check from your own computer:** in Minecraft, add the server as `localhost`. If that works, the server is fine and the problem is the connection.

- **Different Minecraft versions.** Your friends need the same version as the server (shown under its name in Faber).
- **The whitelist is on.** Only whitelisted players can join. Add them in the server's **Players** tab.
- **Cracked or offline players.** With "online mode" on (the default), everyone needs a bought Minecraft account.

**With playit.gg:**

- Wait a minute after starting: the tunnel takes a moment to connect.
- Check Faber shows "connected" under **Settings → playit.gg**. If not, disconnect and link the account again.
- Some school and work networks block playit. Try another network to find out.

**With port forwarding:**

- If Faber says your network doesn't allow it (CGNAT, or your router has no UPnP), it can't work on this network. Use playit.gg instead.
- Doing it by hand: the rule on your router needs the exact local IP, port and protocol (TCP) Faber shows. **Test from the internet** in the port forwarding window checks it.
- Windows Firewall: click **Allow through firewall** in the same window (one admin prompt).

**On your local network:**

- Friends must be on the same Wi-Fi or network, and use the address Faber shows, not `localhost`.
- On Windows, allow Faber through the firewall when it asks, or use **Allow through firewall** in the sharing window.
- Guest networks often keep devices apart. Use the main network.

## The server crashes or won't start

Open the server's **Logs** tab: Faber explains the crashes it recognizes. The common ones:

- **"The port is already in use":** another program uses the server's port, often a Minecraft server started outside Faber. Close it and start again.
- **Out of memory:** give the server more memory in its **Properties** tab, under "Memory and Java", or use fewer mods.
- **A mod or plugin is broken:** the log names it. Turn it off or remove it in the **Mods** or **Plugins** tab, or update it.
- **A mod needs another mod:** install the one it names, or reinstall the mod from the Mods tab (Faber adds what it needs).

If it keeps crashing right after a version change, restore the backup Faber made before the change, in the **Backups** tab.

## Downloads fail

Faber downloads the server software, Java and mods the first time they're needed.

- Check your internet connection, then press **Start** again.
- Antivirus programs sometimes block downloads into the app's folder. Allow Faber, or the folder under **Settings → Servers → Server folder**.
- On networks that need a proxy, downloads may not work yet.

## Opening Faber

- **macOS: "Faber can't be opened" or "is damaged":** open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. Faber isn't signed with a paid Apple certificate yet.
- **Windows: "Windows protected your PC":** click **More info**, then **Run anyway**.
- **Linux: the AppImage doesn't start:** make it runnable (`chmod +x`). On Ubuntu 22.04 and newer, AppImages may also need `libfuse2` (`sudo apt install libfuse2`).
- **Nothing happens when I open it:** Faber may already be running in the tray (next to the clock, or the menu bar on macOS). Click its icon.

## Where are my files?

Everything is in Faber's data folder: **Settings → Servers → Open folder** shows your servers, and **Settings → About → Open folder** the whole thing (servers, backups, downloaded Java).

Uninstalling Faber keeps that folder, so your worlds are safe. Delete it by hand to remove everything.
