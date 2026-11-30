import {$,el,btn,avatar,busy,ask,toast,setOptions} from './ui.js';
import {readQr,favicon} from './import.js';

export function editors(ctx) {
    const f=$('account-form'), dlg=$('editor');
    let old=null, icon='', epoch=0, pending=new Set();
    function preview() { $('icon-preview').replaceChildren(avatar({icon,issuer:$('issuer').value,name:$('name').value})); $('icon-clear').hidden=!icon; }
    function typeFields() {
        const hot=$('type').value==='hotp', steam=$('type').value==='steamtotp';
        if(steam){$('digits').value=5; $('algorithm').value='SHA1'; $('period').value=30;}
        $('digits').disabled=$('algorithm').disabled=steam;
        $('period-row').hidden=hot; $('period').disabled=hot||steam; $('counter-row').hidden=!hot; $('counter').disabled=!hot;
    }
    function edit(a=null) {
        f.reset(); old=a; icon=a?.icon || ''; epoch++; pending=new Set(); $('save-account').disabled=false;
        $('account-error').textContent=''; $('qr-status').textContent=''; $('advanced').open=false;
        $('editor-title').textContent=a?'编辑账号':'添加账号'; $('remove-account').hidden=!a;
        $('import-box').hidden=!!a; $('secret').required=!a; $('secret').placeholder=a?'留空保留原密钥':'输入服务提供的 Base32 密钥';
        setOptions($('group'),[['','未分组'],...ctx.state.groups.map(g=>[g.id,g.name])]);
        for (const k of ['issuer','name','type','algorithm','digits','period','counter']) if(a) $(k).value=a[k];
        $('group').value=a?.group ?? (ctx.filter()==='*'?'':ctx.filter()); typeFields(); preview(); dlg.showModal();
    }
    dlg.addEventListener('close',()=>{epoch++; pending.clear(); f.reset(); $('icon-preview').replaceChildren(); old=null; icon='';});
    $('type').onchange=typeFields; $('issuer').oninput=preview; $('name').oninput=preview;
    $('icon-clear').onclick=()=>{icon=''; $('icon-file').value=''; preview();};
    function imageInput(id, action) {
        const input=$(id);
        input.onchange=async()=>{
            const file=input.files[0]; if(!file) return;
            const version=epoch, ticket=Symbol(); pending.add(ticket); $('save-account').disabled=true;
            $('account-error').textContent=''; input.disabled=true;
            try { await action(file,()=>version===epoch && dlg.open); }
            catch(e) {if(version===epoch) $('account-error').textContent=e.message;}
            finally {pending.delete(ticket); input.value=''; input.disabled=false; if(version===epoch) $('save-account').disabled=!!pending.size;}
        };
    }
    imageInput('qr-file', async(file,current)=>{
        $('qr-status').textContent='正在识别…';
        try { const values=await readQr(file); if (!current()) return;
            Object.entries(values).forEach(([k,v])=>$(k).value=v); typeFields(); preview();
            $('advanced').open=values.type==='hotp' || values.algorithm!=='SHA1' || values.digits!=='6' || values.period!=='30';
            $('qr-status').textContent='已识别，请核对账号后保存。';
        } catch(e){ if(current()) $('qr-status').textContent=''; throw e; }
    });
    imageInput('icon-file',async(file,current)=>{const value=await favicon(file); if(current()){icon=value; preview();}});
    f.onsubmit=e=>{e.preventDefault(); if(pending.size)return;
        busy($('save-account'),$('account-error'),async()=>{
            const data={id:old?.id??'',rev:old?.rev,icon};
            for(const k of ['issuer','name','secret','type','group','algorithm'])data[k]=$(k).value;
            for(const k of ['digits','period','counter'])data[k]=Number($(k).value);
            await ctx.post('save',data); dlg.close(); await ctx.sync(); toast('账号已保存');
        });
    };
    $('remove-account').onclick=()=>{ const a=old; ask('删除账号？','将从保险库移除「'+(a.issuer||a.name)+'」。请先确认仍有其他登录或恢复方式。',async()=>{
        await ctx.post('remove',{id:a.id,rev:a.rev}); dlg.close(); await ctx.sync(); toast('账号已删除');
    }); };
    const gdlg=$('group-dialog');
    function groups(keepDrafts=false) {
        const list=$('group-list'),drafts=new Map();
        if(keepDrafts)for(const form of list.querySelectorAll('.group-entry')){const input=form.querySelector('input');if(input.value!==input.defaultValue)drafts.set(form.dataset.orderId,input.value);}
        list.replaceChildren();const hint=$('group-order-hint');hint.textContent='拖动左侧把手，或点箭头调整分组顺序。';hint.hidden=ctx.state.groups.length<2;
        if(!ctx.state.groups.length) list.append(el('p','还没有自定义分组。','muted group-empty'));
        for(const [i,g] of ctx.state.groups.entries()) {
            const input=el('input');input.defaultValue=g.name;input.value=drafts.get(g.id)??g.name;input.maxLength=32;input.setAttribute('aria-label','分组名称：'+g.name);
            const form=el('form','','group-entry');form.dataset.orderId=g.id;
            const grip=el('span','⠿','group-grip');grip.setAttribute('aria-hidden','true');grip.title='拖动分组';
            const actions=el('div','','group-tools');
            for(const [step,arrow,label] of [[-1,'↑','上移'],[1,'↓','下移']]){
                const b=el('button',arrow,'group-step');b.type='button';b.dataset.step=step;b.title=label+'「'+g.name+'」';
                b.setAttribute('aria-label',b.title);b.disabled=step<0?i===0:i===ctx.state.groups.length-1;actions.append(b);
            }
            const save=el('button','重命名');save.disabled=!input.value.trim()||input.value.trim()===g.name;
            input.oninput=()=>save.disabled=!input.value.trim() || input.value.trim()===g.name;
            form.onsubmit=e=>{e.preventDefault();busy(save,$('group-error'),async()=>{await ctx.post('group.save',{id:g.id,rev:g.rev,name:input.value}); await ctx.sync(); groups(); toast('分组已更新');});};
            const remove=btn('删除','danger-text',()=>ask('删除分组？','「'+g.name+'」中的账号将保留在“未分组”中。',async()=>{
                await ctx.post('group.remove',{id:g.id,rev:g.rev}); await ctx.sync(); groups(); toast('分组已删除');
            }));
            actions.append(save,remove);form.append(grip,input,actions);list.append(form);
        }
    }
    $('groups-open').onclick=()=>{groups(); $('group-form').reset(); $('group-error').textContent=''; gdlg.showModal();};
    $('group-form').onsubmit=e=>{e.preventDefault();busy(e.submitter||$('group-form').querySelector('button'),$('group-error'),async()=>{
        await ctx.post('group.save',{name:$('group-name').value}); await ctx.sync(); groups(); $('group-form').reset(); $('group-name').focus(); toast('分组已创建');
    });};
    return {edit,groups};
}
