import qrcode from "./vendor/qrcode.mjs";
import { crc32, deflateSync } from "node:zlib";
function chunk(type,data){
  const name=Buffer.from(type,"ascii"),length=Buffer.alloc(4),crc=Buffer.alloc(4);
  length.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([name,data])));
  return Buffer.concat([length,name,data,crc]);
}
export function pairingQr(link){
  if(typeof link!=="string"||link.length>2048||!/^[\x21-\x7e]+$/.test(link))throw Error("Invalid pairing link.");
  const u=new URL(link);
  if(u.protocol!=="mcpnotifier:"||u.hostname!=="pair"||u.username||u.password||u.port||u.pathname||u.hash||u.searchParams.getAll("origin").length!==1||u.searchParams.getAll("token").length!==1||[...u.searchParams.keys()].length!==2||!/^npi_[a-f0-9]{64}$/.test(u.searchParams.get("token")))throw Error("Invalid pairing link.");
  const origin=new URL(u.searchParams.get("origin"));
  if(origin.protocol!=="https:"||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)throw Error("Invalid origin.");
  const qr=qrcode(0,"M");qr.addData(link,"Byte");qr.make();
  const modules=qr.getModuleCount(),scale=6,quiet=4,width=(modules+quiet*2)*scale;
  const pixels=Buffer.alloc((width+1)*width,255);
  for(let y=0;y<width;y++){
    pixels[y*(width+1)]=0;
    for(let x=0;x<width;x++){
      const row=Math.floor(y/scale)-quiet,col=Math.floor(x/scale)-quiet;
      if(row>=0&&col>=0&&row<modules&&col<modules&&qr.isDark(row,col))pixels[y*(width+1)+x+1]=0;
    }
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(width,4);header[8]=8;header[9]=0;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(pixels)),chunk("IEND",Buffer.alloc(0))]);
}
