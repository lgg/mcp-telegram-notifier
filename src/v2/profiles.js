// Profiles select presentation/transport only. They never authorize a workspace,
// connection, bot, destination, origin or guest.
export const PROFILES=["universal","chatgpt","claude-code","gemini-cli","hermes","opencode"];
export const PROFILE_LABELS={universal:"Universal / gateway (binary references)",chatgpt:"ChatGPT (native host file references)", "claude-code":"Claude Code (native images)", "gemini-cli":"Gemini CLI (standard media)",hermes:"Hermes Agent (standard media)",opencode:"OpenCode (standard media)"};
const exactNames=new Map([["chatgpt","chatgpt"],["claude code","claude-code"],["claude-code","claude-code"],["gemini cli","gemini-cli"],["gemini-cli","gemini-cli"],["hermes agent","hermes"],["hermes-agent","hermes"],["opencode","opencode"]]);
export function suggestedProfile(clientMetadata) {
  // DCR names are self-declared; this is only an editable consent default.
  return exactNames.get(String(clientMetadata?.client_name||"").trim().toLowerCase())||"universal";
}
export const nativeMediaTypes=profile=>profile==="claude-code"?["image"]:["chatgpt","gemini-cli","hermes","opencode"].includes(profile)?["image","audio"]:[];
export const nativeMediaPreferred=profile=>nativeMediaTypes(profile).length>0;
