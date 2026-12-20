import { PROFILES, PROFILE_LABELS } from "./profiles.js";

export const escapeHtml=value=>String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");

// This document is self-contained. No external fonts, images, style sheets,
// scripts, storage or network requests. System appearance works without JS.
const styles=`
  :root {
    color-scheme: light;
    --page: #eef0f3;
    --surface: #fafbfc;
    --field: #f0f2f5;
    --border: #d3d9e1;
    --text: #19212c;
    --secondary: #495565;
    --accent: #2058b6;
    --accent-hover: #19499c;
    --on-accent: #f3f5fa;
    --focus: #2058b6;
    --warning-bg: #f8efdc;
    --warning-text: #704d08;
    --warning-border: #e5ca90;
    --shadow: 0 16px 48px rgba(27,39,55,.09);
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      color-scheme: dark;
      --page: #000;
      --surface: #101113;
      --field: #191b1e;
      --border: #30343b;
      --text: #e9ebef;
      --secondary: #a9afb9;
      --accent: #9abfff;
      --accent-hover: #b6d0fb;
      --on-accent: #111a2a;
      --focus: #9abfff;
      --warning-bg: #241e13;
      --warning-text: #ebcb8a;
      --warning-border: #554427;
      --shadow: none;
    }
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --page: #000;
    --surface: #101113;
    --field: #191b1e;
    --border: #30343b;
    --text: #e9ebef;
    --secondary: #a9afb9;
    --accent: #9abfff;
    --accent-hover: #b6d0fb;
    --on-accent: #111a2a;
    --focus: #9abfff;
    --warning-bg: #241e13;
    --warning-text: #ebcb8a;
    --warning-border: #554427;
    --shadow: none;
  }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html { min-height: 100%; background: var(--page); }
  body {
    min-height: 100vh;
    min-height: 100dvh;
    margin: 0;
    padding: 24px;
    display: grid;
    place-items: center;
    font: 15px/1.55 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: var(--text);
    background: var(--page);
  }
  .card {
    width: 100%;
    max-width: 520px;
    min-width: 0;
    padding: 32px;
    border: 1px solid var(--border);
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
    margin-bottom: 28px;
  }
  .brand { display: flex; align-items: center; gap: 9px; font-size: 15px; font-weight: 720; letter-spacing: -.025em; }
  .brand-mark {
    width: 28px; height: 28px; flex: none;
    display: grid; place-items: center;
    border-radius: 9px; background: var(--accent); color: var(--on-accent);
    font-size: 16px; font-weight: 800;
  }
  .theme { display: flex; align-items: center; padding: 3px; gap: 2px; border: 1px solid var(--border); border-radius: 12px; background: var(--field); }
  button, select { font: inherit; }
  .theme button {
    appearance: none; border: 1px solid transparent; border-radius: 8px;
    color: var(--secondary); background: transparent;
    padding: 6px 9px; min-height: 34px; font-size: 12px; font-weight: 600; cursor: pointer;
  }
  .theme button[aria-pressed="true"] { border-color: var(--border); color: var(--text); background: var(--surface); }
  .theme button:hover { color: var(--text); }
  h1 { margin: 0 0 8px; font-size: clamp(24px, 5vw, 30px); line-height: 1.18; letter-spacing: -.04em; font-weight: 740; }
  p { margin: 0; }
  .intro, .help { color: var(--secondary); }
  .details {
    margin: 24px 0;
    padding: 16px;
    display: grid;
    gap: 12px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--field);
  }
  .details div { min-width: 0; }
  dt { color: var(--secondary); font-size: 12px; font-weight: 600; }
  dd { margin: 3px 0 0; font-size: 15px; font-weight: 640; overflow-wrap: anywhere; }
  .warning { margin: -10px 0 22px; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--warning-border); color: var(--warning-text); background: var(--warning-bg); font-size: 13px; }
  label { display: block; font-size: 14px; font-weight: 670; margin-bottom: 8px; }
  .select-wrap { position: relative; }
  .select-wrap::after {
    content: ""; position: absolute; right: 18px; top: 50%; width: 9px; height: 9px;
    border: solid var(--secondary); border-width: 0 2px 2px 0;
    transform: translateY(-70%) rotate(45deg); pointer-events: none;
  }
  select {
    appearance: none; display: block; width: 100%; max-width: 100%; min-width: 0; min-height: 52px;
    padding: 13px 40px 13px 14px; border-radius: 12px; border: 1px solid var(--border);
    background: var(--field); color: var(--text); cursor: pointer; font-size: 14px;
  }
  option { color: var(--text); background: var(--field); }
  .help { margin-top: 9px; font-size: 13px; }
  .actions { display: flex; gap: 10px; margin-top: 26px; }
  .actions button {
    appearance: none; border: 1px solid var(--border); border-radius: 12px; min-height: 48px;
    padding: 11px 20px; font-weight: 650; color: var(--text); background: var(--field); cursor: pointer;
  }
  .actions .primary { flex: 1; background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .actions .primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
  .actions .secondary:hover, select:hover { border-color: var(--secondary); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--focus); outline-offset: 3px; }
  @media (max-width: 440px) {
    body { padding: 16px; }
    .card { padding: 22px; border-radius: 20px; }
    .top { margin-bottom: 22px; }
    .actions button { padding-inline: 14px; }
  }
  @media (forced-colors: active) {
    .select-wrap::after { display: none; }
    select { appearance: auto; }
    .theme button[aria-pressed="true"], .actions .primary { border: 2px solid Highlight; }
  }
`;

// Appearance only; the script never reads or changes form data. The local
// choice lasts for this consent document, so every new consent defaults to OS.
const appearanceScript=`
  (() => {
    const group = document.getElementById("appearance");
    const buttons = Array.from(group.querySelectorAll("button"));
    for (const button of buttons) {
      button.addEventListener("click", () => {
        const mode = button.dataset.mode;
        if (mode === "system") delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme = mode;
        for (const option of buttons) option.setAttribute("aria-pressed", String(option === button));
      });
    }
    group.hidden = false;
  })();
`;

export function consentPage({nonce,state,clientName,callbackHost,loopback,suggested}) {
  const options=PROFILES.map(p=>'<option value="'+p+'"'+(p===suggested?" selected":"")+'>'+escapeHtml(PROFILE_LABELS[p])+'</option>').join("");
  const warning=loopback?'<p class="warning">Local callback: verify the requesting application on your device.</p>':"";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Authorize MCP client · Notifier MCP</title>
  <style nonce="${escapeHtml(nonce)}">${styles}</style>
</head>
<body>
  <main class="card">
    <header class="top">
      <div class="brand"><span class="brand-mark" aria-hidden="true">N</span>Notifier MCP</div>
      <div class="theme" id="appearance" role="group" aria-label="Appearance" hidden>
        <button type="button" data-mode="system" aria-pressed="true">System</button>
        <button type="button" data-mode="light" aria-pressed="false">Light</button>
        <button type="button" data-mode="dark" aria-pressed="false">Dark</button>
      </div>
    </header>
    <h1>Connect MCP client</h1>
    <p class="intro">This connection may use the delivery bots and destinations in your workspace.</p>
    <dl class="details">
      <div><dt>Client</dt><dd>${escapeHtml(clientName||"Unnamed client")}</dd></div>
      <div><dt>Callback host</dt><dd>${escapeHtml(callbackHost)}</dd></div>
    </dl>
    ${warning}
    <form method="post" action="/oauth/consent">
      <input type=hidden name=state value="${escapeHtml(state)}">
      <label for="profile">Client media profile</label>
      <div class="select-wrap"><select id="profile" name="profile" aria-describedby="profile-help">${options}</select></div>
      <p class="help" id="profile-help">Choose the profile that matches your MCP client. The profile only changes media compatibility, not permissions.</p>
      <div class="actions">
        <button class="primary" type="submit" name="decision" value="allow">Authorize</button>
        <button class="secondary" type="submit" name="decision" value="deny">Cancel</button>
      </div>
    </form>
  </main>
  <script nonce="${escapeHtml(nonce)}">${appearanceScript}</script>
</body>
</html>`;
}
