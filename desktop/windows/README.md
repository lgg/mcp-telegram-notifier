# Windows companion

Native WPF, .NET 8, Windows 10/11 x64. Build from this directory: dotnet publish McpNotifier/McpNotifier.csproj -c Release -r win-x64 --self-contained true -o publish. No installer or WebView. The portable executable stores settings in LocalAppData/McpNotifier; DPAPI protects the device credential for the current Windows user. It cannot be transferred to another user or machine. Pair with an HTTPS origin and one-time code created by the MCP server. Interactive reception is opt-in. Closing the window hides it in the tray; Quit terminates the connection. Closing an overlay does not answer a request.

This implementation is a work in progress, not a verified release: multi-monitor work-area selection, local preset editor, quiet hours, persistent filtered history, hotkeys, autostart, administrative UI and automated Windows verification are unfinished.

Windows now includes physical-pixel monitor placement, nonactivating informational overlays, optional click-through, local snooze/quiet hours, optional current-user autostart, encrypted bounded local history, revision updates, and administrator-gated presence/device pause/backup controls. These changes are not build-verified. Full-screen handling, hotkeys, complete native preset and group/profile editors, and platform-specific automated checks are still outstanding.

Local presets now support editing, duplication, ordering, deletion, preview, local audio clips, volume, fallback and fixed/status/agent routing. Only metadata is synchronized. Optional Ctrl+Alt+N/M hotkeys and fullscreen overlay suppression are implemented. The native build has not yet been executed. System sounds are OS-controlled one-shot sounds; stop applies to app-owned custom audio. Interactive details are never hidden by a presentation preset.

Admin-granted clients now have group/profile creation, editing and deletion and independent group pause controls. All edits use the revision of the displayed configuration and explicit confirmation. Full native compile and platform verification remain pending.

Informational overlays offer explicit acknowledge, stop audio and one-minute snooze. Acknowledge does not approve any interactive request. Snooze retains the original event deadline and is session-local on Windows; server-confirmed acknowledgments are reconciled on snapshots.

Manual local ZIP backup contains only portable preferences and presets with bounded audio assets. Import validates entry names, sizes, schema and references in private staging; preview precedes explicit merge or replace. A single atomic local settings record now saves presets and preferences together; previous separate settings files remain readable for migration. Server URL, pairing credentials, device identity, history, interactive opt-in, autostart and hotkeys are never imported. Windows and Android archives are platform-specific in v1.0.0. Native build/archive integration still requires verification.

The embedded English JSON catalog is used by WPF markup and static code-generated labels, with current UI culture lookup, English fallback and formatting/plural helpers. Appearance supports System, Light and Dark with shared semantic resources. Remaining dynamic messages and full visual/accessibility verification are not yet complete.

Interactive reminders use one persisted seen marker per request, respect the original deadline and subscription/pause policy, and do not create a second decision.

Local acknowledgement and per-event snooze markers are now stored in a bounded DPAPI-protected file, cleared when pairing changes, and retained only to their original deadline. Offline acknowledgement retries on authenticated reconnection; no replay of stale interactive buttons. A disconnected stream closes the overlay and disables answer actions until a fresh snapshot is observed. These paths require native build and host-side tests.

Native SSE reader and buffered HTTP responses have bounded input allocation. Server-controlled snapshots are never accepted as authorization after stream disconnection.

Admin-granted clients have rename/revoke, timed or indefinite device/group reception pause and central backup merge/replace preview. These dialogs make revision-checked explicit changes only and do not control device power or expand the administrator grant.

Local history stores the first local observation and the preset selected for actual local presentation, separately from the requested preset. Inbox/history search and group by project/task/source. Per-record local deletion retains a bounded tombstone so retained server snapshots do not restore the record; deleting history does not cancel a request. Previous records without observation metadata remain unknown. Retention uses original server creation time to prevent expired history from reappearing.

The overlay HWND is moved to the selected monitor before measuring per-window DPI. Physical placement is clamped to that monitor's working area, including negative desktop coordinates; ordinary notices retain nonactivation/click-through policy. Position changes are debounced and flushed on close, not written to disk for every drag event. Geometry tests are included; mixed-DPI WPF runtime verification remains required.

Local interactive opt-in now reconciles independently of central subscriptions using the shared reception endpoint; a central edit cannot override the local opt-out. The admin interface exposes last-reported reception, effective types, pause deadline and explicit central subscription edits. The preset mode is stored by stable identifier rather than translated display text, and unknown requested IDs use the configured fallback. Source-level changes and policy tests are ready for .NET verification; no native build success is claimed.
