import {$,el,toast,setOptions} from './ui.js';
import {fromFile,fromUri} from './migration.js';

export function batchImport(ctx) {
    const dlg=$('batch-dialog'), file=$('batch-files'), text=$('batch-text'), all=$('batch-all'), list=$('batch-list');
    let rows=[], parts=new Map(), epoch=0, reading=false, saving=false;
    const sig=a=>JSON.stringify([a.type,a.issuer,a.name]);
    const eligible=r=>r.a && (!r.part || r.part.pages.size===r.part.size);
    function reset(){
        epoch++; rows=[]; parts=new Map(); reading=false;saving=false;
        file.value=text.value='';list.replaceChildren();$('batch-group').replaceChildren();
        $('batch-error').textContent=$('batch-status').textContent=''; $('batch-paste').open=false;
    }
    function update(){
        const available=rows.filter(eligible), selected=available.filter(r=>r.checked).length;
        all.checked=available.length>0 && selected===available.length; all.indeterminate=selected>0 && selected<available.length;
        all.disabled=reading||saving||!available.length;
        const skipped=rows.filter(r=>r.error).length;
        $('batch-summary').textContent=rows.length?'已选 '+selected+' / '+available.length+(skipped?' · 跳过 '+skipped+' 项':''):'';
        $('batch-preview').hidden=!rows.length;
        $('batch-submit').textContent=saving?'正在导入…':selected?'导入 '+selected+' 个账号':'确认导入';
        $('batch-submit').disabled=reading||saving||!selected||!!text.value.trim();
        $('batch-parse').disabled=reading||saving||!text.value.trim();
        $('batch-clear').disabled=reading||saving; file.disabled=text.disabled=$('batch-group').disabled=reading||saving;
        for(const b of dlg.querySelectorAll('[data-close]'))b.disabled=saving;
    }
    function draw(){
        const frag=document.createDocumentFragment();
        for(const [i,r] of rows.entries()){
            if(!r.a){const n=el('div','','batch-issue');n.append(el('b',r.source),el('span',r.error));frag.append(n);continue;}
            const label=el('label','','batch-row'),check=el('input');check.type='checkbox';check.id='batch-pick-'+i;
            label.htmlFor=check.id;check.checked=!!eligible(r)&&r.checked; check.disabled=!eligible(r)||reading||saving;
            check.onchange=()=>{r.checked=check.checked;update();};
            const body=el('span','','batch-identity');
            body.append(el('b',r.a.issuer||r.a.name),el('small',r.a.issuer?r.a.name:r.source));
            const notes=[r.note,r.duplicate?'同名账号，默认不选':''].filter(Boolean);
            if(!eligible(r))notes.push('等待其余迁移码');
            if(notes.length)body.append(el('small',notes.join(' · '),'batch-warn'));
            label.append(check,body,el('span',r.a.type==='steamtotp'?'Steam':r.a.type.toUpperCase(),'tag'));frag.append(label);
        }
        list.replaceChildren(frag);
        const status=[];
        for(const p of parts.values()){
            const missing=Array.from({length:p.size},(_,i)=>i).filter(i=>!p.pages.has(i));
            status.push(missing.length?'Google 迁移码：还缺第 '+missing.map(i=>i+1).join('、')+' 张（共 '+p.size+' 张）':'Google 迁移码：已收齐 '+p.size+' 张');
        }
        $('batch-status').textContent=status.join('；');update();
    }
    function addResult(result,source){
        let part;
        if(result.part){
            const m=result.part; part=parts.get(m.id);
            if(!part){part={size:m.size,pages:new Set()};parts.set(m.id,part);}
            if(part.size!==m.size)throw new Error('同一 Google 批次的分片数量不一致，请核对来源。');
            if(part.pages.has(m.index)){rows.push({source,error:'该批次第 '+(m.index+1)+' 张已读取，已跳过重复图片。'});return;}
            part.pages.add(m.index);
        }
        const known=new Set([...ctx.state.accounts,...rows.filter(r=>r.a).map(r=>r.a)].map(sig));
        for(const r of result.rows){
            if(r.a?.sourceGroup!==undefined && !$('batch-group').querySelector('option[value="@source"]')){
                const option=new Option('保留导出文件中的分组','@source');$('batch-group').prepend(option);
                if(!rows.some(r=>r.a)&&ctx.filter()==='*')$('batch-group').value='@source';
            }
            if(r.a){const k=sig(r.a);r.duplicate=known.has(k);r.checked=!r.duplicate;r.part=part; known.add(k);}
            rows.push(r);
        }
    }
    async function read(inputs,parse){
        if(reading||saving||!inputs.length)return;
        const turn=epoch;reading=true;$('batch-error').textContent='';draw();
        for(const [i,input] of inputs.entries()){
            if(turn!==epoch||!dlg.open)return;
            const source=input.name||'第 '+input.line+' 行';
            $('batch-status').textContent='正在读取 '+(i+1)+' / '+inputs.length+'…';
            try { const result=await parse(input,source);if(turn!==epoch||!dlg.open)return;addResult(result,source);}
            catch(e){if(turn!==epoch||!dlg.open)return;rows.push({source,error:e.message});}
        }
        reading=false;draw();
    }
    $('batch-open').onclick=()=>{
        reset();setOptions($('batch-group'),[['','未分组'],...ctx.state.groups.map(g=>[g.id,g.name])]);
        $('batch-group').value=ctx.filter()==='*'?'':ctx.filter();draw();dlg.showModal();
    };
    dlg.addEventListener('close',reset);dlg.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
    file.onchange=()=>{const files=[...file.files];file.value='';read(files,fromFile);};
    text.oninput=update;
    $('batch-parse').onclick=()=>{
        const lines=text.value.split(/\r?\n/).map((s,i)=>({s:s.trim(),line:i+1})).filter(l=>l.s);
        if(lines.length>5000){$('batch-error').textContent='一次最多解析 5000 行链接。';return;}
        text.value='';read(lines,(l,source)=>fromUri(l.s,source));
    };
    $('batch-clear').onclick=()=>{rows=[];parts.clear();$('batch-error').textContent='';draw();};
    all.onchange=()=>{for(const r of rows.filter(eligible))r.checked=all.checked;draw();};
    $('batch-submit').onclick=async()=>{
        if(reading||saving||text.value.trim())return;
        const items=rows.filter(r=>eligible(r)&&r.checked).map(r=>r.a);
        if(!items.length)return;
        if(items.length>1000){$('batch-error').textContent='每次最多导入 1000 个账号，请减少勾选数量。';return;}
        const turn=epoch;saving=true;draw();$('batch-error').textContent='';
        let result;
        try{result=await ctx.post('import',{group:$('batch-group').value,items});}
        catch(e){if(turn===epoch&&dlg.open){saving=false;draw();$('batch-error').textContent=e.message;}return;}
        if(turn!==epoch||!dlg.open)return;
        dlg.close();
        const message='已导入 '+result.added+' 个账号'+(result.skipped?'，跳过 '+result.skipped+' 个重复项':'');
        try{await ctx.sync();toast(message);}catch{toast(message+'。刷新页面可查看。');}
    };
}
