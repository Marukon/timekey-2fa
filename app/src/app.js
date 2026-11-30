import {$,el,btn,glyph,avatar,busy,toast} from './ui.js';
import {editors} from './editor.js';
import {batchImport} from './batch.js';
import {codeList} from './codes.js';
import {organize} from './organize.js';
import {groupOrdering} from './group-order.js';

const state={ready:false,open:false,csrf:'',groups:[],accounts:[]};
let filter='*',syncId=0,idleTimer,idleAt=Infinity,absoluteAt=Infinity,locking=false;
const lockKey='timekey:lock:'+location.pathname;
let barrier=false;try{barrier=sessionStorage.getItem(lockKey)==='1'||localStorage.getItem(lockKey)==='1';}catch{}
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel(lockKey):null;
function latch(on){barrier=on;try{if(on)sessionStorage.setItem(lockKey,'1');else sessionStorage.removeItem(lockKey);}catch{}}
function otherLock(){latch(true);closeLocal();}
if(channel)channel.onmessage=e=>{if(e.data==='lock')otherLock();if(e.data==='locked'&&barrier)sync().catch(()=>{});};
addEventListener('storage',e=>{if(e.key===lockKey&&e.newValue==='1')otherLock();});
const media=matchMedia('(prefers-color-scheme: dark)');
let pref='auto'; try {pref=localStorage.getItem('xuhu-auth-theme')||'auto';} catch {}
function theme(){
    document.documentElement.dataset.theme=pref==='auto'?(media.matches?'dark':'light'):pref;
    const label='主题：'+({auto:'跟随系统',light:'浅色',dark:'深色'}[pref]||'跟随系统')+'（点击切换）';
    $('theme').title=label; $('theme').setAttribute('aria-label',label);
    $('theme-text').textContent=label.split('（')[0];
}
theme(); media.addEventListener('change',theme);
$('theme').onclick=()=>{pref=({auto:'light',light:'dark',dark:'auto'})[pref]||'auto'; theme(); try{localStorage.setItem('xuhu-auth-theme',pref);}catch{} toast($('theme').title.split('（')[0]);};

async function request(action,data={}) {
    const options=action?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrf},body:JSON.stringify({...data,action})}:{};
    const endpoint=['import','reorder','group.reorder'].includes(action)?'api.php?batch=1':!action&&barrier?'api.php?status=1':'api.php';
    let r; try{r=await fetch(endpoint,{...options,cache:'no-store',credentials:'same-origin'});}
    catch {throw new Error('无法连接保险库，请检查网络后重试。');}
    let j; try{j=await r.json();}catch{throw new Error('服务器响应异常，请检查 PHP 配置和 HTTPS 连接。');}
    if(!r.ok) {
        if(r.status===401 && state.open) { closeLocal(); await sync(); }
        const error=new Error(j.error||'操作失败，请重试。');error.status=r.status;throw error;
    }
    if(j.csrf) state.csrf=j.csrf;
    if(action && !['tick','codes'].includes(action) && state.open) scheduleLock();
    return j;
}
function scheduleLock(seconds=900){clearTimeout(idleTimer); idleAt=Math.min(absoluteAt,Date.now()+seconds*1000); idleTimer=setTimeout(checkIdle,Math.max(0,idleAt-Date.now()));}
async function checkIdle(){
    if(!state.open)return;
    latch(true);closeLocal();
    try { await sync(); } catch(e){$('gate-error').textContent=e.message;}
}
function gate(){
    const setup=!state.ready;
    $('username-row').hidden=!(setup||state.named); $('login-name').required=setup||state.named;
    $('setup-row').hidden=$('repeat-row').hidden=!setup; $('repeat').required=$('setup-token').required=setup;
    $('password').autocomplete=setup?'new-password':'current-password'; $('password').minLength=setup?12:1;
    $('gate-title').textContent=setup?'创建保险库':'解锁保险库';
    $('gate-sub').textContent=setup?'设置登录用户名和至少 12 个字符的主密码。':state.named?'输入用户名和主密码，查看你的双重验证码。':'输入主密码，查看你的双重验证码。';
    $('enter').textContent=setup?'创建保险库':'解锁'; $('gate').hidden=false;
}
function closeLocal(){
    syncId++;state.open=false;state.accounts=[];state.groups=[];filter='*';clearTimeout(idleTimer);codes.clear();codes.begin();organizer.reset();groupOrder.reset();
    $('settings').open=false;$('groups-open').hidden=$('display-option').hidden=true;
    for(const d of document.querySelectorAll('dialog[open]'))d.close();
    ['tabs','rows','compact-group','group-list','group','icon-preview'].forEach(id=>$(id).replaceChildren());
    $('login-form').reset(); $('account-form').reset(); $('group-form').reset(); $('search').value='';
    state.username=''; $('owner-open').hidden=true; $('owner-form').reset();
    $('summary').textContent=$('list-title').textContent=$('toast').textContent=$('gate-error').textContent='';
    $('groupbar').hidden=$('lock').hidden=$('workspace').hidden=true; gate();
}
async function lock(){
    if(locking)return; locking=true;latch(true);try{localStorage.setItem(lockKey,'1');}catch{}channel?.postMessage('lock');closeLocal(); $('enter').disabled=true;
    try{const result=await request('lock');state.named=result.named;gate();channel?.postMessage('locked');}catch(e){$('gate-error').textContent='本机页面已锁定；服务器未确认，请恢复连接后重新登录。';}
    finally{locking=false; $('enter').disabled=false; $(state.named?'login-name':'password').focus();}
}
$('lock').onclick=lock;
async function sync(){
    const stamp=++syncId, data=await request(); if(stamp!==syncId)return;
    Object.assign(state,data); $('loading').hidden=true;
    if(!state.open||barrier){closeLocal(); return;}
    if(!state.orderRev)state.accounts.sort((a,b)=>(a.issuer||a.name).localeCompare(b.issuer||b.name,'zh-CN')||a.name.localeCompare(b.name));
    absoluteAt=Date.now()+data.absoluteRemaining*1000;scheduleLock(data.idleRemaining);
    $('workspace').hidden=$('groupbar').hidden=$('lock').hidden=false; $('gate').hidden=true;
    $('owner-open').hidden=state.named;
    $('groups-open').hidden=$('display-option').hidden=false;
    if(filter!=='*' && filter!=='' && !state.groups.some(g=>g.id===filter))filter='*';
    if(filter===''&&!state.accounts.some(a=>a.group===''))filter='*';
    codes.clear();renderTabs();renderRows();
}
$('login-form').onsubmit=e=>{e.preventDefault();busy($('enter'),$('gate-error'),async()=>{
    const password=$('password').value;
    if(barrier){const info=await request();state.csrf=info.csrf;state.named=info.named;}
    if(!state.ready && password!==$('repeat').value) throw new Error('两次输入的主密码不一致。');
    await request(state.ready?'unlock':'setup',{username:$('login-name').value,password,token:$('setup-token').value.trim()}); $('login-form').reset();
    latch(false);try{localStorage.removeItem(lockKey);}catch{}await sync(); $('add').focus();
});};
const {edit,groups}=editors({state,filter:()=>filter,post:request,sync});
const groupOrder=groupOrdering({state,post:request,refresh:async()=>{await sync();if(state.open&&$('group-dialog').open)groups(true);}});
const organizer=organize({state,post:request,sync,render:renderRows,clearCodes:()=>codes.clear()});
const codes=codeList({state,post:request,sync,render:renderRows,selecting:organizer.mode});
batchImport({state,filter:()=>filter,post:request,sync});
$('owner-open').onclick=()=>{ $('owner-error').textContent=''; $('owner-dialog').showModal(); };
$('owner-form').onsubmit=e=>{e.preventDefault();busy($('owner-save'),$('owner-error'),async()=>{
    await request('owner.set',{username:$('owner-name').value}); $('owner-dialog').close(); await sync(); toast('登录用户名已设置');
});};
$('add').onclick=()=>edit();
function changeFilter(id,tab=false){filter=id;codes.clear();renderTabs();renderRows();if(tab)$('tabs').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});}
$('compact-group').onchange=e=>changeFilter(e.target.value);
function renderTabs(){
    groupOrder.cancel();
    const n=new Map(); for(const a of state.accounts)n.set(a.group,(n.get(a.group)||0)+1);
    const choices=[['*','全部',state.accounts.length],...state.groups.map(g=>[g.id,g.name,n.get(g.id)||0])];
    if(n.get(''))choices.push(['','未分组',n.get('')]);
    $('compact-group').replaceChildren(...choices.map(([id,name,count])=>new Option(name+' · '+count,id)));$('compact-group').value=filter;
    const nodes=choices.map(([id,name,count])=>{
        const b=btn(name,'tab',()=>changeFilter(id,true));if(id!=='*')b.dataset.dropGroup=id;
        if(id&&id!=='*'){b.dataset.orderId=id;if(state.groups.length>1)b.title='拖动调整「'+name+'」的位置';}
        b.setAttribute('aria-pressed',String(filter===id)); b.append(el('small',String(count))); return b;
    });
    $('tabs').replaceChildren(...nodes);
}
function rowButton(label,cls,icon,action){
    const b=btn('',cls,action); if(icon)b.append(glyph(icon)); b.setAttribute('aria-label',label); b.title=label; return b;
}
function renderRows(){
    const active=document.activeElement?.dataset?.focus;
    const term=$('search').value.trim().toLocaleLowerCase();
    const groupAccounts=state.accounts.filter(a=>filter==='*'||a.group===filter);
    const items=groupAccounts.filter(a=>[a.name,a.issuer].some(x=>x.toLocaleLowerCase().includes(term)));
    $('list-title').textContent=filter==='*'?'全部账号':(state.groups.find(g=>g.id===filter)?.name||'未分组');
    $('summary').textContent=term?items.length+' / '+groupAccounts.length:String(groupAccounts.length);
    organizer.current(items);codes.begin();
    const rows=$('rows'); rows.replaceChildren();
    const selecting=organizer.mode();
    for(const a of items) {
        const row=el(selecting?'label':'article','','row'), main=el(selecting?'span':'div','','row-main'), identity=el('span','','identity');
        row.dataset.account=a.id;
        identity.append(el('b',a.issuer||a.name),el('small',a.issuer?a.name:a.type.toUpperCase()));
        main.append(organizer.leading(a),identity,el('span',state.groups.find(g=>g.id===a.group)?.name||'未分组','tag'));
        if(selecting)row.htmlFor='pick-'+a.id;
        else{
            const modify=rowButton('编辑 '+(a.issuer||a.name),'icon','edit',()=>edit(a));modify.dataset.focus='edit-'+a.id;
            main.append(codes.component(a),modify);
        }
        row.append(main);rows.append(row);
    }
    $('empty').hidden=items.length>0;
    if(!items.length){
        $('empty-title').textContent=term?'没有找到匹配的账号':state.accounts.length?'这个分组还没有账号':'添加你的第一个账号';
        $('empty-note').textContent=term?'可以换个服务名称或用户名再试一次。':'用绑定 2FA 时的二维码截图或设置密钥添加。';
        $('empty-action').textContent=term?'清除搜索':'从二维码或密钥添加';
        $('empty-action').onclick=()=>{if(term){$('search').value='';renderRows();$('search').focus();}else edit();};
    }
    codes.paint();if(active)rows.querySelector('[data-focus="'+CSS.escape(active)+'"]')?.focus({preventScroll:true});
}
$('search').oninput=()=>{codes.clear();renderRows();};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.open&&Date.now()>=idleAt)checkIdle();});
const settings=$('settings'),trigger=settings.querySelector('summary');
document.addEventListener('pointerdown',e=>{if(settings.open&&!settings.contains(e.target))settings.open=false;});
settings.addEventListener('keydown',e=>{if(e.key==='Escape'){settings.open=false;trigger.focus();}});
for(const id of ['owner-open','groups-open'])$(id).addEventListener('click',()=>{settings.open=false;});
for(const id of ['owner-dialog','group-dialog'])$(id).addEventListener('close',()=>{if(state.open)trigger.focus();});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
sync().then(()=>{if(!state.open && state.ready)$(state.named?'login-name':'password').focus();}).catch(e=>{$('loading').textContent=e.message;});
