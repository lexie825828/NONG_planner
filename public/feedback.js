// Cosmetic feedback only; business handlers retain control over every action.
let pressed;
function release(){pressed?.classList.remove('is-pressed');pressed=null;}
document.addEventListener('pointerdown',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;release();pressed=b;b.classList.add('is-pressed');},true);
document.addEventListener('pointerup',release,true);document.addEventListener('pointercancel',release,true);window.addEventListener('blur',release);
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled||matchMedia('(prefers-reduced-motion: reduce)').matches)return;b.classList.remove('tap-feedback');requestAnimationFrame(()=>{b.classList.add('tap-feedback');setTimeout(()=>b.classList.remove('tap-feedback'),240);});},true);
