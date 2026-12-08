// Adaptive overview: only presentation; never changes run selection or execution permissions.
(()=>{const main=$('main'),bar=$('mobileOverview'),buttons=[...bar.querySelectorAll('[data-mobile-overview]')];
 const select=mode=>{if(!['summary','topology','detail'].includes(mode)||(!primaryScope&&mode==='topology'))return;main.dataset.mobileOverview=mode;for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.mobileOverview===mode));if(mode==='topology')requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));};
 for(const b of buttons){if(!primaryScope&&b.dataset.mobileOverview==='topology')b.hidden=true;b.addEventListener('click',()=>select(b.dataset.mobileOverview));}select('summary');
})();
