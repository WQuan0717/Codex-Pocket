// Only images uploaded as binary pixels in a data URL. A phone cannot ask the PC
// to read a path or fetch a remote resource.
export function validImage(value,upload=true){
  if(typeof value!=='string'||value.length>(upload?1600100:4000100))return false;
  const match=/^data:image\/(jpeg|png|webp);base64,/.exec(value);
  if(!match||upload&&match[1]==='webp')return false;
  const b64=value.slice(match[0].length);
  if(b64.length%4||b64.length<16||!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))return false;
  const b=Buffer.from(b64,'base64');
  if(match[1]==='png')return b.length>32&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
     &&b.subarray(12,16).toString()==='IHDR'&&b.readUInt32BE(16)*b.readUInt32BE(20)<=32000000;
  if(match[1]==='jpeg')return b[0]===255&&b[1]===216&&b[2]===255&&b.at(-2)===255&&b.at(-1)===217;
  return b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP';
}
export function validBatch(images){
 return Array.isArray(images)&&images.length>0&&images.length<=4&&images.every(i=>validImage(i))&&images.reduce((s,i)=>s+i.length,0)<=6400400;
}
