// Generates the extension icons (PNG) with no dependencies.
// Usage: node tools/make-icons.js
const fs = require('fs'), zlib = require('zlib'), path = require('path');
function crc32(buf){let c,crc=0xffffffff;for(let n=0;n<buf.length;n++){c=(crc^buf[n])&0xff;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crc=(crc>>>8)^c;}return (crc^0xffffffff)>>>0;}
function chunk(type,data){const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const td=Buffer.concat([Buffer.from(type),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(td));return Buffer.concat([len,td,crc]);}
function png(w,h,rgba){const raw=Buffer.alloc((w*4+1)*h);for(let y=0;y<h;y++){raw[y*(w*4+1)]=0;rgba.copy(raw,y*(w*4+1)+1,y*w*4,(y+1)*w*4);}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=6;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);}
function sample(u,v){ // u,v in [0,1]; returns [r,g,b,a]
 const r=0.22, x=Math.abs(u-0.5), y=Math.abs(v-0.5), m=0.5-r;
 const dx=Math.max(x-m,0), dy=Math.max(y-m,0);
 if (Math.hypot(dx,dy)>r) return [0,0,0,0];
 // gradient violet -> blue
 const t=(u+v)/2; let c=[124+(37-124)*t, 58+(99-58)*t, 237+(235-237)*t];
 // viewfinder corners
 const cu=u-0.5, cv=v-0.5, ax=Math.abs(cu), ay=Math.abs(cv);
 const inCorner=(ay>0.235&&ay<0.29&&ax>0.13&&ax<0.29)||(ax>0.235&&ax<0.29&&ay>0.13&&ay<0.29);
 const ring=Math.hypot(cu,cv); const lens=(ring<0.12&&ring>0.075);
 const dot=Math.hypot(cu-0.035,cv+0.035)<0.03;
 if (inCorner||lens) c=[255,255,255];
 if (dot) c=[255,255,255];
 if (Math.hypot(cu,cv)<=0.075&&!dot) c=[255,255,255].map((w,i)=>c[i]*0.55+w*0.0+ (i==0?20:i==1?20:40));
 return [c[0],c[1],c[2],255];}
for (const s of [16,32,48,128]){const ss=4,buf=Buffer.alloc(s*s*4);
 for(let y=0;y<s;y++)for(let x=0;x<s;x++){let acc=[0,0,0,0];
  for(let j=0;j<ss;j++)for(let i=0;i<ss;i++){const p=sample((x+(i+.5)/ss)/s,(y+(j+.5)/ss)/s);acc[0]+=p[0]*p[3];acc[1]+=p[1]*p[3];acc[2]+=p[2]*p[3];acc[3]+=p[3];}
  const o=(y*s+x)*4,a=acc[3];buf[o]=a?acc[0]/a:0;buf[o+1]=a?acc[1]/a:0;buf[o+2]=a?acc[2]/a:0;buf[o+3]=a/(ss*ss);}
 fs.writeFileSync(path.join(__dirname,'..','icons',`icon${s}.png`),png(s,s,buf));}
console.log('icons written');
