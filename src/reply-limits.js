export const REPLY_MAX_PARTS=10, REPLY_MAX_TEXT=8000;
function bounded(env,key,fallback,min,max){
  const raw=env[key];if(raw===undefined||raw==="")return fallback;
  if(!/^\d+$/.test(raw))throw Error("Invalid "+key+".");
  const value=Number(raw);if(!Number.isSafeInteger(value)||value<min||value>max)throw Error("Invalid "+key+".");
  return value;
}
export function replyLimits(env=process.env){
  const file=bounded(env,"REPLY_MAX_FILE_BYTES",20_000_000,1024,20_000_000);
  const total=bounded(env,"REPLY_MAX_TOTAL_BYTES",50_000_000,file,200_000_000);
  const inline=bounded(env,"REPLY_MAX_INLINE_BYTES",Math.min(file,4*1024*1024),1024,Math.min(file,16*1024*1024));
  const cache=bounded(env,"REPLY_CACHE_BYTES",Math.max(file,64*1024*1024),file,256*1024*1024);
  return Object.freeze({max_parts:REPLY_MAX_PARTS,max_text_chars:REPLY_MAX_TEXT,max_file_bytes:file,max_total_bytes:total,max_inline_bytes:inline,cache_bytes:cache,cache_ttl_seconds:bounded(env,"REPLY_CACHE_TTL_SECONDS",120,15,600),max_audio_seconds:bounded(env,"REPLY_MAX_AUDIO_SECONDS",600,1,3600),chunk_bytes:64*1024});
}
export const REPLY_LIMITS=replyLimits();
export const REPLY_MAX_FILE_BYTES=REPLY_LIMITS.max_file_bytes,REPLY_MAX_TOTAL_BYTES=REPLY_LIMITS.max_total_bytes;

export function streamedReplyLimits(env=process.env){
  const enabled=env.TELEGRAM_API_MODE==="local"&&Boolean(env.TELEGRAM_LOCAL_FILES_ROOT);
  const file=enabled?bounded(env,"REPLY_STREAM_MAX_FILE_BYTES",2000000000,20000000,4000000000):0;
  return Object.freeze({enabled,max_file_bytes:file,max_total_bytes:enabled?bounded(env,"REPLY_STREAM_MAX_TOTAL_BYTES",Math.max(file,4000000000),file,8000000000):0});
}
export const REPLY_STREAM_LIMITS=streamedReplyLimits();
export const REPLY_METADATA_MAX_FILE_BYTES=Math.max(REPLY_MAX_FILE_BYTES,REPLY_STREAM_LIMITS.max_file_bytes);
export const REPLY_METADATA_MAX_TOTAL_BYTES=Math.max(REPLY_MAX_TOTAL_BYTES,REPLY_STREAM_LIMITS.max_total_bytes);
