// A file reference is untrusted input even when the host supplies it. Do not
// follow redirects or send credentials to arbitrary or internal destinations.
export function nativeFileUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw Error("Invalid ChatGPT attachment URL."); }
  const host = url.hostname;
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
      !(host === "oaiusercontent.com" || host.endsWith(".oaiusercontent.com") || host === "chatgpt.com")) {
    throw Error("ChatGPT attachment download host is not allowed.");
  }
  return url;
}
