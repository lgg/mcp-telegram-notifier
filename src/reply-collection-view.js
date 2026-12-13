export function publicReplyPart({id,text,attachment,transcript,forwarded_from,links,album_id,message_id}){
  return {id,...((forwarded_from||album_id)&&Number.isSafeInteger(message_id)?{message_order:message_id}:{}),...(album_id?{album_id}:{}),...(text?{text}:{}),...(forwarded_from?{forwarded_from}:{}),...(links?{links}:{}),...(transcript?{transcription_available:true}:{}),...(attachment?{attachment:{kind:attachment.kind,size:attachment.size,filename:attachment.filename,mime_type:attachment.mime_type,...(attachment.duration_seconds!==undefined?{duration_seconds:attachment.duration_seconds}:{})}}:{})};
}
export function collectionPage(event,after=0,limit=10){
  if(event.type!=="text"||event.reply_mode!=="collect")throw Error("Not a collected reply.");
  const parts=event.telegram?.collection?.parts??[];
  const state=event.state==="pending"&&event.telegram?.state==="delivery_failed"?"delivery_failed":event.state;
  if((state==="pending"||state==="answered")&&after>parts.length)throw Error("Cursor beyond reply collection.");
  const page=parts.slice(after,after+limit);
  return {request_id:event.id.replaceAll("-",""),state,revision:event.revision,part_count:parts.length,attachment_count:parts.filter(p=>p.attachment).length,complete:state==="answered",after,next_cursor:after+page.length,has_more:after+page.length<parts.length,parts:page.map(publicReplyPart)};
}
