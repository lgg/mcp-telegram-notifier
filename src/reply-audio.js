const tag=(bytes,offset,length)=>bytes.toString("ascii",offset,offset+length);
// Identify the container from bounded bytes, not a filename or Telegram's
// declared MIME. This is format recognition, not audio decoding/transcription.
export function detectReplyAudio(bytes){
  if(bytes.length>=47&&tag(bytes,0,4)==="OggS"&&bytes[4]===0&&(bytes[5]&2)!==0){
    const count=bytes[26],start=27+count;
    if(count>0&&start+19<=bytes.length&&bytes[27]>=19&&bytes[27]<255&&tag(bytes,start,8)==="OpusHead"&&bytes[start+8]===1&&bytes[start+9]>0)return "audio/ogg";
  }
  if(bytes.length>=44&&tag(bytes,0,4)==="RIFF"&&tag(bytes,8,4)==="WAVE"&&bytes.readUInt32LE(4)+8===bytes.length){
    let pos=12,fmt=false,data=false;
    while(pos+8<=bytes.length){const size=bytes.readUInt32LE(pos+4),end=pos+8+size;if(end>bytes.length)break;
      if(tag(bytes,pos,4)==="fmt "&&size>=16)fmt=true;
      if(tag(bytes,pos,4)==="data"&&size>0)data=true;
      pos=end+(size&1);
    }
    if(fmt&&data)return "audio/wav";
  }
  if(bytes.length>=42&&tag(bytes,0,4)==="fLaC"&&(bytes[4]&127)===0&&bytes.readUIntBE(5,3)===34)return "audio/flac";
  let offset=0;
  if(bytes.length>=10&&tag(bytes,0,3)==="ID3"){
    if([...bytes.subarray(6,10)].some(n=>n>127))return null;
    offset=10+((bytes[6]<<21)|(bytes[7]<<14)|(bytes[8]<<7)|bytes[9])+((bytes[5]&16)!==0?10:0);
  }
  if(offset+4<=bytes.length&&bytes[offset]===255&&(bytes[offset+1]&0xe0)===0xe0&&(bytes[offset+1]&0x18)!==8&&(bytes[offset+1]&6)===2&&(bytes[offset+2]&0xf0)!==0&&(bytes[offset+2]&0xf0)!==0xf0&&(bytes[offset+2]&12)!==12)return "audio/mpeg";
  if(bytes.length>=16&&tag(bytes,4,4)==="ftyp"&&["M4A ","M4B "].includes(tag(bytes,8,4))&&bytes.readUInt32BE(0)>=16&&bytes.readUInt32BE(0)<=bytes.length)return "audio/mp4";
  return null;
}
