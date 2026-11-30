// Decode and downsize locally. The server receives a seed only when the form is saved.
async function raster(file, side, icon) {
    if (!file || file.size>8*1024*1024) throw new Error('请选择 8 MB 以内的图片。');
    const allowed=icon ? /\.(ico|png|webp|gif|jpe?g|svg|bmp)$/i : /\.(png|webp|gif|bmp|jpe?g)$/i;
    if (!allowed.test(file.name) || (!icon && /svg/i.test(file.type))) throw new Error('请选择支持的图片格式。');
    const url=URL.createObjectURL(file), img=new Image();
    try {
        img.src=url; await img.decode();
        if (!img.naturalWidth || img.naturalWidth*img.naturalHeight>32000000) throw new Error('图片过大，请先裁剪。');
        const scale=Math.min(1,side/Math.max(img.naturalWidth,img.naturalHeight));
        const c=document.createElement('canvas'); c.width=Math.max(1,Math.round(img.naturalWidth*scale)); c.height=Math.max(1,Math.round(img.naturalHeight*scale));
        const ctx=c.getContext('2d',{willReadFrequently:!icon}); ctx.drawImage(img,0,0,c.width,c.height); return c;
    } catch(e) { throw new Error(e.name==='EncodingError'?'无法读取图片，请换一张 PNG 或 JPEG 图片。':e.message); }
    finally { URL.revokeObjectURL(url); }
}
export async function favicon(file) { return (await raster(file,80,true)).toDataURL('image/png'); }

export function parseOtp(raw) {
    let u; try { u=new URL(raw); } catch { throw new Error('图片中的二维码未包含 2FA 账号。'); }
    if (u.protocol!=='otpauth:' || !['totp','hotp','steam','steamtotp'].includes(u.host) || u.username || u.password)
        throw new Error('无法识别单账号链接；Google 迁移码请使用「批量导入」。');
    const p=u.searchParams, type=['steam','steamtotp'].includes(u.host)?'steamtotp':u.host;
    for (const k of ['secret','algorithm','digits','period','counter','issuer']) if(p.getAll(k).length>1) throw new Error('二维码包含重复参数：'+k);
    let label; try {label=decodeURIComponent(u.pathname.slice(1));} catch {throw new Error('二维码中的账号名称编码无效。');}
    const colon=label.indexOf(':'), prefix=colon<0?'':label.slice(0,colon).trim(), name=(colon<0?label:label.slice(colon+1)).trim();
    const issuer=p.get('issuer')?.trim() || prefix, secret=(p.get('secret')||'').replace(/[\s-]/g,'').toUpperCase();
    const algorithm=(p.get('algorithm')??'SHA1').toUpperCase(), digits=p.get('digits')??(type==='steamtotp'?'5':'6'), period=p.get('period')??'30', counter=p.get('counter')??(type==='hotp'?'':'0');
    if (!name || !/^[A-Z2-7]+=*$/.test(secret)) throw new Error('二维码缺少有效的账号名称或 Base32 密钥。');
    if(type==='steamtotp' && (algorithm!=='SHA1'||digits!=='5'||period!=='30')) throw new Error('Steam Guard 参数无效。');
    if (prefix && issuer!==prefix) throw new Error('二维码中的两个服务名称不一致，请核对后手动录入。');
    if (!['SHA1','SHA256','SHA512','MD5'].includes(algorithm) || !/^(?:[1-9]|10)$/.test(digits) ||
        !/^\d+$/.test(period) || +period<1 || +period>3600 || !/^\d+$/.test(counter) || !Number.isSafeInteger(+counter))
        throw new Error('二维码含有不支持的算法、位数、周期或计数器。');
    return {type,issuer,name,secret,algorithm,digits,period,counter};
}
export async function qrText(file) {
    const [c,{default:decode}]=await Promise.all([raster(file,2200,false),import('./vendor/jsQR.cjs')]);
    const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height);
    const qr=decode(pixels.data,pixels.width,pixels.height);
    if (!qr) throw new Error('没有识别到二维码，请裁剪到单个清晰、完整的二维码。');
    return qr.data;
}
export async function readQr(file) {return parseOtp(await qrText(file));}
