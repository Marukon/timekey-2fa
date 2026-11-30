import {parseOtp,qrText,favicon} from './import.js';

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const utf8=new TextEncoder();
const requireValue=(condition,message)=>{if(!condition)throw new Error(message);};
function integer(x,min,max,label) {
    requireValue((typeof x==='number'||(typeof x==='string'&&/^\d+$/.test(x))) &&
        Number.isSafeInteger(+x) && +x>=min && +x<=max,label+'无效。'); return +x;
}
function nameField(x,max,required,label) {
    requireValue(typeof x==='string' && (!required||x.trim()) && utf8.encode(x.trim()).length<=max &&
        !/[\u0000-\u001f\u007f]/.test(x.trim()),label+'无效。'); return x.trim();
}
function normalized(a) {
    const type=a.type, issuer=nameField(a.issuer??'',240,false,'服务名称'), name=nameField(a.name,320,true,'用户名');
    requireValue(['totp','hotp','steamtotp'].includes(type),'不支持该验证码类型。');
    requireValue(typeof a.secret==='string','缺少密钥。');
    const clean=a.secret.toUpperCase().replace(/[\s-]/g,''), m=/^([A-Z2-7]+)(={0,6})$/.exec(clean);
    requireValue(m && clean.length<=1024,'Base32 密钥无效。');
    const secret=m[1], rem=secret.length%8;
    requireValue([0,2,4,5,7].includes(rem) && (!m[2]||m[2].length===(8-rem)%8)
        && !(alphabet.indexOf(secret.at(-1))&((1<<(rem*5%8))-1)),'Base32 密钥长度或填充位无效。');
    const algorithm=String(a.algorithm??'SHA1').toUpperCase(), digits=integer(a.digits??(type==='steamtotp'?5:6),1,10,'位数');
    requireValue(['SHA1','SHA256','SHA512','MD5'].includes(algorithm),'不支持该摘要算法。');
    const period=integer(a.period??30,1,3600,'周期'),counter=integer(a.counter??0,0,Number.MAX_SAFE_INTEGER,'计数器');
    requireValue(type!=='steamtotp'||(algorithm==='SHA1'&&digits===5&&period===30),'Steam Guard 参数无效。');
    return {name,issuer,secret,type,algorithm,digits,period,counter,icon:''};
}
function base32(bytes) {
    let n=0,bits=0,s='';
    for(const b of bytes){n=(n<<8)|b;bits+=8;while(bits>=5){bits-=5;s+=alphabet[(n>>bits)&31];} n &= (1<<bits)-1;}
    return s+(bits?alphabet[(n<<(5-bits))&31]:'');
}
const iconTypes={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/x-icon':'ico','image/vnd.microsoft.icon':'ico','image/svg+xml':'svg','image/bmp':'bmp'};
async function fromJson(text,source) {
    let j;try{j=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw new Error('JSON 格式无效。');}
    requireValue(j?.schema===1 && Array.isArray(j.data),'请选择 2FAuth 的 schema 1 导出文件。');
    requireValue(j.data.length>0 && j.data.length<=5000,'JSON 须包含 1–5000 个账号。');
    const rows=[];
    for(const [i,x] of j.data.entries()) {
        const origin=source+' · 第 '+(i+1)+' 项';
        try{
            requireValue(x && typeof x==='object','记录格式无效。');
            const a=normalized({type:x.otp_type,issuer:x.service,name:x.account,secret:x.secret,digits:x.digits,algorithm:x.algorithm,period:x.period,counter:x.counter});
            if(j.app==='TimeKey 2FA'&&typeof x.timekey_group==='string')a.sourceGroup=nameField(x.timekey_group,100,false,'来源分组');
            let note='';
            if(x.icon_file) {
                try {
                    const ext=iconTypes[x.icon_mime]||String(x.icon||'').split('.').pop().toLowerCase();
                    requireValue(Object.values(iconTypes).includes(ext)&&typeof x.icon_file==='string'&&x.icon_file.length<=8*1024*1024,'图标格式无效');
                    const bytes=Uint8Array.from(atob(x.icon_file),c=>c.charCodeAt(0));
                    const mime=Object.keys(iconTypes).find(k=>iconTypes[k]===ext);
                    a.icon=await favicon(new File([bytes],'icon.'+ext,{type:mime}));
                } catch {note='内嵌图标无法读取，可在导入后重新上传';}
            } else if(x.icon) note='文件中只有图标名称，可在导入后上传';
            if(typeof x.legacy_uri==='string' && x.legacy_uri.length<=8192 && /^otpauth:\/\//i.test(x.legacy_uri)) a.legacyUri=x.legacy_uri;
            rows.push({a,source:origin,note});
        }catch(e){rows.push({source:origin,error:e.message});}
    }
    return {rows};
}
async function google(raw,source) {
    const {default:Pbf}=await import('./vendor/pbf.js');
    let u;try{u=new URL(raw);}catch{throw new Error('Google 迁移链接无效。');}
    requireValue(u.protocol==='otpauth-migration:' && u.host==='offline' && !u.username && !u.password &&
        u.searchParams.getAll('data').length===1,'Google 迁移链接无效。');
    const data=u.searchParams.get('data').replace(/ /g,'+').replace(/-/g,'+').replace(/_/g,'/');
    requireValue(data.length && data.length<=65536,'迁移码长度无效。');
    let packet;
    try{
        const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)), p=new Pbf(bytes);
        const wire=(r,t)=>requireValue(r.type===t,'字段编码无效');
        packet=p.readFields((t,o,r)=>{
            if(t===1) {
                wire(r,2);const sub=new Pbf(r.readBytes());
                const entry=sub.readFields((tag,acc,b)=>{
                    if(tag===1){wire(b,2);acc.secret=base32(b.readBytes());}
                    if(tag===2||tag===3){wire(b,2);acc[tag===2?'name':'issuer']=b.readString();}
                    if(tag>=4&&tag<=8){wire(b,0);acc[['algorithm','digits','type','counter','period'][tag-4]]=b.readVarint(true);}
                },{algorithm:0,digits:0,type:0,counter:0});
                requireValue(sub.pos===sub.length && o.entries.length<1000,'子记录不完整');o.entries.push(entry);
            } else if(t>=2&&t<=5) {wire(r,0);o[['version','size','index','id'][t-2]]=r.readVarint(true);}
        },{entries:[],size:1,index:0,id:0,version:1});
        requireValue(p.pos===p.length,'记录不完整');
    }catch{throw new Error('Google 迁移码数据损坏或不完整。');}
    requireValue(packet.version===1,'不支持该 Google 迁移码版本。');
    requireValue(packet.size>=1 && packet.size<=1000 && packet.index>=0 && packet.index<packet.size && packet.entries.length,'Google 迁移码分片信息无效。');
    const rows=packet.entries.map((x,i)=>{
        const origin=source+' · 第 '+(i+1)+' 项';
        try{
            let name=x.name||'', issuer=x.issuer||'';
            if(issuer && name.startsWith(issuer+':'))name=name.slice(issuer.length+1).trim();
            else if(!issuer && name.includes(':')){const colon=name.indexOf(':');issuer=name.slice(0,colon);name=name.slice(colon+1).trim();}
            requireValue(x.algorithm>=0 && x.algorithm<=4 && x.digits>=0 && x.digits<=2,'迁移码包含未知算法或位数。');
            const a=normalized({...x,name,issuer,type:[null,'hotp','totp'][x.type],algorithm:['SHA1','SHA1','SHA256','SHA512','MD5'][x.algorithm],
                digits:[6,6,8][x.digits],period:x.period||30});
            return {a,source:origin};
        }catch(e){return {source:origin,error:e.message};}
    });
    return {rows,part:packet.size>1?{id:packet.id,size:packet.size,index:packet.index}:null};
}
export async function fromUri(text,source){
    const raw=text.trim();
    if(/^otpauth-migration:/i.test(raw)) return google(raw,source);
    return {rows:[{source,a:normalized(parseOtp(raw))}]};
}
export async function fromFile(file) {
    if(/\.json$/i.test(file.name)||file.type==='application/json'){
        requireValue(file.size<=32*1024*1024,'JSON 文件超过 32 MB，请拆分导出。');
        return fromJson(await file.text(),file.name);
    }
    return fromUri(await qrText(file),file.name);
}
