import {$,toast} from './ui.js';

// The tabs and the manager share a saved group order, but use different drag axes.
export function groupOrdering(ctx) {
    const tabs=$('tabs'), list=$('group-list'), dialog=$('group-dialog');
    let drag=null,mark=null,frame=0,suppress=null,saving=false;

    function moveNode(parent,key,anchor,after) {
        const children=[...parent.children],id=n=>n.dataset.orderId??n.value;
        const item=children.find(n=>id(n)===key),at=children.find(n=>id(n)===anchor);
        if(!item||!at)return;
        const ref=after?at.nextElementSibling:at;
        if(item===ref||item.nextElementSibling===ref)return;
        if(parent.moveBefore)parent.moveBefore(item,ref);else parent.insertBefore(item,ref);
    }
    async function move(id,anchor,after,control) {
        if(!ctx.state.open||saving||id===anchor)return;
        const original=ctx.state.groups,ordered=original.slice(),from=ordered.findIndex(g=>g.id===id);
        if(from<0||!ordered.some(g=>g.id===anchor))return;
        const [entry]=ordered.splice(from,1),to=ordered.findIndex(g=>g.id===anchor)+Number(after);
        if(from===to)return;
        ordered.splice(to,0,entry);saving=true;if(dialog.open)$('group-error').textContent='';
        const restore=control?.matches(':focus')||control?.matches('.group-grip');
        try{
            const r=await ctx.post('group.reorder',{ids:ordered.map(g=>g.id),orderRev:ctx.state.groupOrderRev});
            if(!ctx.state.open)return;
            if(ctx.state.groups!==original){await ctx.refresh();return;}
            ctx.state.groups=ordered;ctx.state.groupOrderRev=r.orderRev;
            const select=$('compact-group'),filter=select.value;
            for(const parent of [tabs,list,select])moveNode(parent,id,anchor,after);
            select.value=filter;
            for(const [i,row] of [...list.querySelectorAll('.group-entry')].entries()){
                row.querySelector('[data-step="-1"]').disabled=i===0;
                row.querySelector('[data-step="1"]').disabled=i===ordered.length-1;
            }
            if(restore&&control?.isConnected&&(document.activeElement===control||document.activeElement===document.body||!control.matches('button'))){
                const focus=control.matches('.group-grip,:disabled')?control.closest('.group-entry')?.querySelector('[data-step]:enabled'):control;
                focus?.focus({preventScroll:true});focus?.scrollIntoView({block:'nearest',inline:'nearest'});
            }
            const message='「'+entry.name+'」已移至第 '+(to+1)+' 位';
            if(dialog.open)$('group-order-hint').textContent=message;else toast(message);
        }catch(error){
            if(!ctx.state.open)return;
            if(error.status===409)await ctx.refresh().catch(()=>{});
            if(ctx.state.open){if(dialog.open)$('group-error').textContent=error.message;else toast(error.message);}
        }finally{saving=false;}
    }
    function unmark(){if(mark){mark.removeAttribute('data-insert');mark=null;}}
    function cancel(){
        if(!drag)return;
        const d=drag;drag=null;cancelAnimationFrame(frame);unmark();d.item.classList.remove('group-lift');
        if(d.handle.hasPointerCapture(d.pointer))d.handle.releasePointerCapture(d.pointer);
    }
    function destination(){
        const d=drag,at=document.elementFromPoint(d.x,d.y)?.closest('[data-order-id]');
        if(!at||at.parentElement!==d.root||at===d.item)return null;
        const box=at.getBoundingClientRect(),after=d.horizontal?d.x>=box.left+box.width/2:d.y>=box.top+box.height/2;
        if((after?at.nextElementSibling:at.previousElementSibling)===d.item)return null;
        return {at,after};
    }
    function indicate(){
        const spot=destination();if(mark!==spot?.at)unmark();
        if(spot){mark=spot.at;mark.dataset.insert=spot.after?'after':'before';}
    }
    function scroll(time){
        const d=drag;if(!d?.active)return;
        const port=d.horizontal?tabs:dialog,box=port.getBoundingClientRect(),v=d.horizontal?d.x:d.y,
            start=d.horizontal?box.left:box.top,end=d.horizontal?box.right:box.bottom;
        if(d.x>=box.left&&d.x<=box.right&&d.y>=box.top&&d.y<=box.bottom){
            const speed=v<start+30?-(start+30-v)/30:Math.max(0,(v-end+30)/30);
            if(speed){const dist=speed*Math.min(32,time-(d.last||time))*.6;
                if(d.horizontal)port.scrollLeft+=dist;else port.scrollTop+=dist;indicate();}
        }
        d.last=time;frame=requestAnimationFrame(scroll);
    }
    for(const root of [tabs,list]){
        root.addEventListener('pointerdown',e=>{
            suppress=null;
            const item=e.target.closest('[data-order-id]'),handle=root===tabs?item:e.target.closest('.group-grip');
            if(drag||saving||!e.isPrimary||e.button!==0||!handle||!item||ctx.state.groups.length<2)return;
            drag={root,item,handle,horizontal:root===tabs,pointer:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,active:false};
            handle.setPointerCapture(e.pointerId);
        });
        root.addEventListener('pointermove',e=>{
            const d=drag;if(!d||d.root!==root||d.pointer!==e.pointerId)return;
            d.x=e.clientX;d.y=e.clientY;
            if(!d.active){
                if(Math.abs(d.horizontal?d.x-d.startX:d.y-d.startY)<6)return;
                d.active=true;suppress=d.handle;d.item.classList.add('group-lift');frame=requestAnimationFrame(scroll);
            }
            indicate();
        });
        root.addEventListener('pointerup',e=>{
            const d=drag;if(!d||d.root!==root||d.pointer!==e.pointerId)return;
            d.x=e.clientX;d.y=e.clientY;const spot=d.active?destination():null;cancel();
            if(spot)move(d.item.dataset.orderId,spot.at.dataset.orderId,spot.after,d.handle);
        });
        for(const event of ['pointercancel','lostpointercapture'])root.addEventListener(event,e=>{if(drag?.pointer===e.pointerId)cancel();});
        root.addEventListener('click',e=>{
            if(e.detail&&suppress?.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();suppress=null;}
        },true);
    }
    list.addEventListener('click',e=>{
        const control=e.target.closest('[data-step]');if(!control||control.disabled)return;
        const item=control.closest('.group-entry'),after=control.dataset.step==='1',at=after?item.nextElementSibling:item.previousElementSibling;
        if(at?.dataset.orderId)move(item.dataset.orderId,at.dataset.orderId,after,control);
    });
    addEventListener('keydown',e=>{if(e.key==='Escape'&&drag){e.preventDefault();cancel();}});
    addEventListener('blur',cancel);dialog.addEventListener('close',cancel);
    return {cancel,reset(){cancel();suppress=null;$('group-order-hint').textContent=$('group-error').textContent='';}};
}
