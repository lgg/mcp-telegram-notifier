# Windows companion

Native WPF, .NET 8, Windows 10/11 x64. Build from this directory: dotnet publish McpNotifier/McpNotifier.csproj -c Release -r win-x64 --self-contained true -o publish. No installer or WebView. The portable executable stores settings in LocalAppData/McpNotifier; DPAPI protects the device credential for the current Windows user. It cannot be transferred to another user or machine. Pair with an HTTPS origin and one-time code created by the MCP server. Interactive reception is opt-in. Closing the window hides it in the tray; Quit terminates the connection. Closing an overlay does not answer a request.

This implementation is a work in progress, not a verified release: multi-monitor work-area selection, local preset editor, quiet hours, persistent filtered history, hotkeys, autostart, administrative UI and automated Windows verification are unfinished.

Windows now includes physical-pixel monitor placement, nonactivating informational overlays, optional click-through, local snooze/quiet hours, optional current-user autostart, encrypted bounded local history, revision updates, and administrator-gated presence/device pause/backup controls. These changes are not build-verified. Full-screen handling, hotkeys, complete native preset and group/profile editors, and platform-specific automated checks are still outstanding.
