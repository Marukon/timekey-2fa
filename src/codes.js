import {$,el,btn,toast} from './ui.js';

export function codeList(ctx) {
    const pref='timekey:show:'+location.pathname;
    let always=false;
    try{always=localStorage.getItem(pref)==='1';}catch{}
    const toggle=$('display-codes');toggle.checked=always;
    let opened='',epoch=0,fetching=false,retry=0;
    const cache=new Map(), cells=new Map();
    const active=id=>ctx.state.open && !document.hidden && !ctx.selecting() && (always||opened===id);
    const formatted=s=>s.replace(/^(\d{3,4})(\d{3,4})$/,'$1 $2');
    function clear(){epoch++;cache.clear();opened='';retry=0;for(const c of cells.values()){c.token.hidden=true;c.num.textContent=c.time.textContent='';}}
    function begin(){cells.clear();}
    function put(id,r,now){cache.set(id,{...r,until:r.expires?performance.now()+Math.max(0,r.expires-now)*1000:Infinity});}
    function label(node,text){if(node.textContent!==text)node.textContent=text;}
    function paint(){
        for(const [id,c] of cells){
            const show=active(id),copy=always||show;
            if(c.token.hidden===show)c.token.hidden=!show;
            label(c.button,copy?'复制':'查看');
            const actionName=copy?'复制验证码':'查看并复制验证码';
            if(c.button.title!==actionName){c.button.title=actionName;c.button.setAttribute('aria-label',actionName);}
            const val=cache.get(id),seconds=val?Math.ceil((val.until-performance.now())/1000):0;
            label(c.num,show&&seconds>0&&val?formatted(val.code):show?'··· ···':'');
            label(c.time,!show?'':c.a.type==='hotp'?'计数 '+c.a.counter:seconds>0?seconds+' 秒':'更新中');
            if(c.close.hidden!==always)c.close.hidden=always;
        }
    }
    async function refresh(){
        if(!always&&!opened)return;
        paint();if(fetching||Date.now()<retry)return;
        const ids=[...cells.keys()].filter(id=>active(id)&&(!cache.has(id)||cache.get(id).until<=performance.now()));
        if(!ids.length)return;fetching=true;const generation=epoch;
        try{for(let i=0;i<ids.length;i+=100){
            if(generation!==epoch)break;
            const part=ids.slice(i,i+100),r=await ctx.post('codes',{ids:part});
            if(generation!==epoch)break;
            for(const id of part){if(!active(id))continue;const v=r.codes[id];
                if(!v||v.rev!==cells.get(id)?.a.rev){await ctx.sync();return;}put(id,v,r.now);}
            paint();
        }}catch(e){if(generation===epoch){cache.clear();retry=Date.now()+5000;paint();toast(e.message);}}
        finally{fetching=false;}
    }
    function component(a){
        const area=el('div','','credential'),token=el('div','','token'); token.hidden=true;
        const line=el('div','','token-line'),num=el('strong','','code-num'),time=el('small','','timing');
        const close=btn('收起','mini',()=>{clear();paint();});
        line.append(time,close);
        if(a.type==='hotp'){const next=btn('下一个','mini',async()=>{next.disabled=true;const e=epoch;
            try{const r=await ctx.post('next',{id:a.id,rev:a.rev});if(!ctx.state.open)return;a.counter=r.counter;a.rev=r.rev;if(e===epoch&&active(a.id)){put(a.id,r,r.now);paint();}}
            catch(err){toast(err.message);await ctx.sync().catch(()=>{});}finally{next.disabled=false;}});
            line.append(next);}
        token.append(num,line);
        const button=btn('查看','reveal',async()=>{
            if(!always && opened!==a.id){clear();opened=a.id;}paint();button.disabled=true;const e=epoch;
            const fresh=ctx.post('code',{id:a.id}).then(async r=>{
                if(e!==epoch||!active(a.id))throw new Error('账号视图已关闭。');
                if(r.rev!==a.rev){await ctx.sync();throw new Error('账号已更新，请再试一次。');}
                put(a.id,r,r.now);paint();return r.code;
            });
            try{
                if(window.ClipboardItem&&navigator.clipboard?.write){
                    const blob=fresh.then(code=>new Blob([code],{type:'text/plain'}));blob.catch(()=>{});
                    await navigator.clipboard.write([new ClipboardItem({'text/plain':blob})]);
                }else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(await fresh);}
                else{await fresh;throw new Error('请选中验证码手动复制。');}
                if(e===epoch)toast('验证码已复制');
            }catch(err){try{await fresh;if(e===epoch)toast('验证码已显示，请选中后手动复制。');}catch(failure){if(e===epoch)toast(failure.message);}}
            finally{button.disabled=false;}
        });
        button.dataset.focus='code-'+a.id;area.append(token,button);cells.set(a.id,{a,token,num,time,button,close});return area;
    }
    toggle.onchange=()=>{always=toggle.checked;try{localStorage.setItem(pref,always?'1':'0');}catch{}clear();ctx.render();};
    document.addEventListener('visibilitychange',()=>{clear();if(!document.hidden)refresh();});
    setInterval(()=>{if(ctx.state.open&&!document.hidden)refresh();},400);
    return {clear,begin,component,paint};
}
