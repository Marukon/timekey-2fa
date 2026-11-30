import {$,el,btn,avatar,busy,setOptions,toast} from './ui.js';
export function organize(ctx){
    let mode=false,selected=new Map(), visible=[], moving=[], exporting=[],drag=null,suppress=null,ordering=false,frame=0,mark=null;
    const refs=()=>[...selected].map(([id,rev])=>({id,rev})),ref=a=>({id:a.id,rev:a.rev});
    const choices=()=>[...ctx.state.groups.map(g=>[g.id,g.name]),['','未分组']];
    function message(){const n=selected.size; $('multi-bar').hidden=!mode;
        $('picked-count').textContent='已选 '+n; $('multi-move').disabled=$('multi-export').disabled=!n;
        $('select-mode').textContent=mode?'完成':'选择';$('select-mode').setAttribute('aria-pressed',String(mode));
        $('pick-visible').checked=!!visible.length&&visible.every(a=>selected.has(a.id));
        $('pick-visible').indeterminate=!$('pick-visible').checked&&visible.some(a=>selected.has(a.id));$('pick-visible').disabled=!visible.length;
    }
    function endDrag(){if(!drag)return;const {handle,pointer}=drag;drag=null;if(handle.hasPointerCapture(pointer))handle.releasePointerCapture(pointer);
        cancelAnimationFrame(frame);mark?.classList.remove('drop-active','drop-before','drop-after');mark=null;
        handle.closest('.row')?.classList.remove('drag-source');$('drop-shelf').hidden=true;$('drop-groups').replaceChildren();document.body.classList.remove('dragging');}
    function reset(){mode=false;selected.clear();moving=[];exporting=[];visible=[];endDrag();message();$('export-pass').value='';$('move-group').replaceChildren();}
    function current(items){visible=items;const present=new Set(ctx.state.accounts.map(a=>a.id));for(const id of selected.keys())if(!present.has(id))selected.delete(id);message();}
    function openMove(rows){moving=rows;const single=!mode&&rows.length===1,idx=visible.findIndex(a=>a.id===rows[0]?.id);
        $('order-actions').hidden=!single;$('order-up').disabled=idx<=0;$('order-down').disabled=idx<0||idx===visible.length-1;
        $('move-title').textContent=single?'调整账号':'移动到分组';setOptions($('move-group'),choices());
        if(single){const a=visible[idx];$('move-group').value=a.group;$('move-count').textContent=a.issuer||a.name;}
        else $('move-count').textContent='将 '+rows.length+' 个账号移入：';
        $('move-error').textContent='';$('move-dialog').showModal();}
    async function reorder(id,anchor,after){
        if(ordering||id===anchor||!ctx.state.open)return;
        const previous=visible.map(a=>a.id);if(!previous.includes(id)||!previous.includes(anchor))return;
        const sequence=previous.filter(x=>x!==id);sequence.splice(sequence.indexOf(anchor)+Number(after),0,id);
        if(sequence.every((x,i)=>x===previous[i]))return;
        const snapshot=ctx.state.accounts,pool=new Set(previous),byId=new Map(snapshot.map(a=>[a.id,a]));let i=0;
        const ids=snapshot.map(a=>pool.has(a.id)?sequence[i++]:a.id);ordering=true;
        try{
            const r=await ctx.post('reorder',{ids,orderRev:ctx.state.orderRev});if(!ctx.state.open)return;
            if(ctx.state.accounts!==snapshot){await ctx.sync();return;}
            ctx.state.accounts=ids.map(x=>byId.get(x));ctx.state.orderRev=r.orderRev;
            if($('move-dialog').open)$('move-dialog').close();
            const list=$('rows'),nodes=new Map([...list.children].map(n=>[n.dataset.account,n])),ordered=ids.filter(x=>nodes.has(x));
            // Keep live codes, checkbox state and focus on their original nodes.
            let next=list.firstElementChild;
            for(const key of ordered){const n=nodes.get(key);if(n===next)next=next.nextElementSibling;
                else if(list.moveBefore)list.moveBefore(n,next);else list.insertBefore(n,next);}
            current(ordered.map(x=>byId.get(x)));const row=nodes.get(id);
            row?.scrollIntoView({block:'nearest'});row?.querySelector('.move-handle')?.focus({preventScroll:true});
            if(row&&!matchMedia('(prefers-reduced-motion: reduce)').matches)row.animate([{opacity:.6},{opacity:1}],160);
            toast((byId.get(id).issuer||byId.get(id).name)+'：顺序已保存');
        }catch(e){if(ctx.state.open){if($('move-dialog').open)$('move-dialog').close();await ctx.sync().catch(()=>{});toast(e.message);}}
        finally{ordering=false;}
    }
    for(const [key,delta] of [['order-up',-1],['order-down',1]])$(key).onclick=()=>{
        const id=moving[0]?.id,adj=visible[visible.findIndex(a=>a.id===id)+delta];if(adj)reorder(id,adj.id,delta>0);
    };
    async function applyMove(rows,group){const r=await ctx.post('move',{refs:rows,group});if(!ctx.state.open)return;
        $('move-dialog').close();mode=false;selected.clear();await ctx.sync();toast('已移动 '+r.moved+' 个账号');}
    $('select-mode').onclick=()=>{mode=!mode;selected.clear();ctx.clearCodes();ctx.render();};
    $('pick-visible').onchange=()=>{for(const a of visible){if($('pick-visible').checked)selected.set(a.id,a.rev);else selected.delete(a.id);}ctx.render();};
    $('multi-move').onclick=()=>openMove(refs());
    $('move-form').onsubmit=e=>{e.preventDefault();busy($('move-submit'),$('move-error'),()=>applyMove(moving,$('move-group').value));};
    $('multi-export').onclick=()=>{exporting=refs();$('export-pass').value='';$('export-error').textContent='';$('export-count').textContent='导出所选 '+exporting.length+' 个账号（2FAuth JSON）。';$('export-dialog').showModal();};
    $('export-dialog').addEventListener('close',()=>{$('export-pass').value='';exporting=[];});
    $('export-form').onsubmit=e=>{e.preventDefault();busy($('export-submit'),$('export-error'),async()=>{
        const selection=exporting;const password=$('export-pass').value;$('export-pass').value='';
        const doc=await ctx.post('export',{refs:selection,password});
        if(!ctx.state.open || !$('export-dialog').open || selection!==exporting)return;
        const url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'})),link=el('a');
        link.href=url;link.download='timekey-2fa-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
        $('export-dialog').close();toast('已生成 '+doc.data.length+' 个账号的导出文件');
    });};
    function target(x,y){return document.elementFromPoint(x,y)?.closest('[data-drop-group],#rows [data-account]');}
    function destination(x,y){
        const n=target(x,y);if(!n)return null;if(n.hasAttribute('data-drop-group'))return {n,cls:'drop-active'};
        const from=visible.findIndex(a=>a.id===drag.a.id),to=visible.findIndex(a=>a.id===n.dataset.account),box=n.getBoundingClientRect();
        const after=y>box.top+box.height/2;
        return from===to||(after?to+1===from:to-1===from)?null:{n,after,cls:after?'drop-after':'drop-before'};
    }
    function highlight(){const d=destination(drag.cx,drag.cy);
        if(mark===d?.n&&mark?.classList.contains(d.cls))return;
        mark?.classList.remove('drop-active','drop-before','drop-after');mark=d?.n;if(mark)mark.classList.add(d.cls);}
    function scrollDrag(time){if(!drag?.on)return;const top=document.querySelector('header').getBoundingClientRect().bottom,bottom=$('drop-shelf').getBoundingClientRect().top;
        const y=drag.cy,dt=Math.min(32,time-(drag.lastTime||time));drag.lastTime=time;
        if(y>top&&y<bottom){const factor=y<top+40?-Math.min(1,(top+40-y)/40):Math.max(0,Math.min(1,(y-bottom+40)/40));
            if(factor){window.scrollBy(0,factor*dt*.7);highlight();}}
        frame=requestAnimationFrame(scrollDrag);}
    function press(e,a,handle){
        if(drag||ordering||!e.isPrimary||e.button!==0)return;
        drag={a,handle,pointer:e.pointerId,x:e.clientX,y:e.clientY,on:false};handle.setPointerCapture(e.pointerId);
    }
    function slide(e){if(!drag||e.pointerId!==drag.pointer)return;
        drag.cx=e.clientX;drag.cy=e.clientY;if(!drag.on){if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<8)return;
            drag.on=true;$('drop-groups').replaceChildren(...choices().map(([id,name])=>{const n=el('span',name);n.dataset.dropGroup=id;return n;}));
            $('drop-shelf').hidden=false;document.body.classList.add('dragging');drag.handle.closest('.row')?.classList.add('drag-source');frame=requestAnimationFrame(scrollDrag);}
        const box=$('drop-groups'),r=box.getBoundingClientRect();
        if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom){if(e.clientY<r.top+22)box.scrollTop-=24;else if(e.clientY>r.bottom-22)box.scrollTop+=24;}
        highlight();
    }
    function release(e){if(!drag||e.pointerId!==drag.pointer)return;const {a,on,handle}=drag,t=on?destination(e.clientX,e.clientY):null;
        if(on){suppress=handle;setTimeout(()=>{if(suppress===handle)suppress=null;},400);}
        endDrag();if(t?.cls==='drop-active')applyMove([ref(a)],t.n.dataset.dropGroup).catch(err=>toast(err.message));
        else if(t)reorder(a.id,t.n.dataset.account,t.after);
    }
    addEventListener('pointermove',slide);addEventListener('pointerup',release);addEventListener('pointercancel',e=>{if(drag?.pointer===e.pointerId)endDrag();});addEventListener('blur',endDrag);
    addEventListener('keydown',e=>{if(e.key==='Escape')endDrag();});
    function leading(a){
        if(mode){const wrap=el('span','','row-select'),box=el('input');box.type='checkbox';box.id='pick-'+a.id;box.checked=selected.has(a.id);
            box.onchange=()=>{if(box.checked)selected.set(a.id,a.rev);else selected.delete(a.id);message();};wrap.append(box);return wrap;}
        const handle=btn('','move-handle',()=>{if(suppress!==handle)openMove([ref(a)]);});handle.title='拖动排序或移入分组；点击查看更多操作';handle.ariaLabel='调整 '+(a.issuer||a.name)+' 的顺序或分组';handle.append(avatar(a));handle.onpointerdown=e=>press(e,a,handle);handle.onlostpointercapture=()=>{if(drag?.handle===handle)endDrag();};return handle;
    }
    return {current,leading,reset,mode:()=>mode};
}
