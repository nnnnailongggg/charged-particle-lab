// Cheap container checks shared by browser uploads and server-side decoding.
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n&1)?(n>>>1)^0xedb88320:n>>>1;
  return n;
});
function pngValid(bytes,view){
  let offset=8,hasData=false,chunks=0;
  while(offset+12<=bytes.length && ++chunks<=4096){
    const length=view.getUint32(offset),type=view.getUint32(offset+4);
    const end=offset+8+length;
    if(end+4>bytes.length)return false;
    if(offset===8 && (type!==0x49484452||length!==13))return false;
    if(type===0x6163544c)return false; // animated PNG
    let crc=0xffffffff;
    for(let i=offset+4;i<end;i++)crc=(crc>>>8)^crcTable[(crc^bytes[i])&255];
    if(((crc^0xffffffff)>>>0)!==view.getUint32(end))return false;
    offset=end+4;
    if(type===0x49444154 && length)hasData=true;
    if(type===0x49454e44)return hasData && !length && offset===bytes.length;
  }
  return false;
}
export function matchesContainer(bytes,mime){
  if(bytes.length<12)return false;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  switch(mime){
    case 'image/png':
      return view.getUint32(0)===0x89504e47 && view.getUint32(4)===0x0d0a1a0a && pngValid(bytes,view);
    case 'image/jpeg':
      return view.getUint16(0)===0xffd8 && bytes[2]===255 && view.getUint16(bytes.length-2)===0xffd9;
    case 'image/webp':
      return view.getUint32(0)===0x52494646 && view.getUint32(8)===0x57454250 &&
        view.getUint32(4,true)+8===bytes.length;
    default:return false;
  }
}
