export const $ = id => document.getElementById(id);
export function el(tag, text = '', cls = '') {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
}
export function glyph(name) {
    const ns='http://<scrubbed-url-domain>/2000/svg', svg=document.createElementNS(ns,'svg'), use=document.createElementNS(ns,'use');
    use.setAttribute('href','#i-'+name); svg.setAttribute('aria-hidden','true'); svg.append(use); return svg;
}
export function btn(label, cls, action) {
    const b=el('button',label,cls); b.type='button'; b.onclick=action; return b;
}
export function avatar(a) {
    const n=el('div','','avatar'); n.setAttribute('aria-hidden','true');
    if (a.icon) { const img=el('img'); img.alt=''; img.src=a.icon; n.append(img); }
    else n.textContent=Array.from(a.issuer || a.name || '钥')[0].toUpperCase();
    return n;
}
export function setOptions(node, list) { node.replaceChildren(...list.map(([value,name])=>new Option(name,value))); }
let toastTimer;
export function toast(message) { clearTimeout(toastTimer); $('toast').textContent=message; toastTimer=setTimeout(()=>$('toast').textContent='',3500); }
export async function busy(button, errorNode, fn) {
    if (button.disabled) return;
    button.disabled=true; errorNode.textContent='';
    try { await fn(); } catch(e) { errorNode.textContent=e.message; }
    finally { button.disabled=false; }
}
export function ask(title,message,execute) {
    $('confirm-title').textContent=title; $('confirm-text').textContent=message; $('confirm-error').textContent='';
    $('confirm-yes').onclick=()=>busy($('confirm-yes'),$('confirm-error'),async()=>{await execute(); $('confirm').close();});
    $('confirm').showModal();
}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('confirm').addEventListener('close',()=>{$('confirm-yes').onclick=null; $('confirm-text').textContent='';});
// A keyboard-only alternative to reaching for the search field. Never hijack text entry or dialogs.
document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const active=document.activeElement;
    const typing=active && (active.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(active.tagName));
    if (event.key==='/' && !typing && !$('workspace').hidden && !document.querySelector('dialog[open]')) {
        event.preventDefault(); $('search').focus();
    } else if (event.key==='Escape' && active===$('search')) {
        active.blur();
    }
});
