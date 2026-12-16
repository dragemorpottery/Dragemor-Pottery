/* Guest favourites and informational reservation clocks. Never authorizes a purchase. */
(() => {
  const key = 'dragemorFavouritesV1';
  const valid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id);
  let memory = [];
  let temporary = false;
  function read() {
    try {
      const data = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(data)) memory = data.filter(x => x && valid(x.id) && typeof x.name === 'string').slice(0,200);
    } catch { temporary = true; }
    return memory;
  }
  function save(list) {
    memory = list;
    try { localStorage.setItem(key,JSON.stringify(list)); temporary = false; }
    catch { temporary = true; }
    sync();
  }
  function reservationText(until, own = false, now = Date.now()) {
    const end = typeof until === 'number' ? until : Date.parse(until || '');
    const minutes = Math.ceil((end-now)/60000);
    if (!Number.isFinite(minutes)) return own ? 'Dein Bezahlvorgang läuft. Die Reservierung endet bei Abbruch oder Ablauf.' : 'Dieses Einzelstück befindet sich in einem Bezahlvorgang.';
    if (minutes <= 0) return 'Zahlungsfrist abgelaufen – Verfügbarkeit wird geprüft. Ein Kauf ist erst nach Freigabe möglich.';
    return own ? 'Für deinen Bezahlvorgang noch ca. '+minutes+' Min. reserviert. Danach bleibt das Stück im Warenkorb, sofern verfügbar.' : 'Gerade in einem Bezahlvorgang. Voraussichtlich in '+minutes+' Min. wieder verfügbar, falls nicht verkauft.';
  }
  function sync() {
    const items = read();
    document.querySelectorAll('[data-dp-favourite]').forEach(button => {
      const saved = items.some(x=>x.id===button.dataset.dpFavourite);
      button.textContent = saved ? '♥ Gemerkt' : '♡ Stück merken';
      button.setAttribute('aria-pressed',String(saved));
    });
    document.querySelectorAll('[data-dp-favourites-open]').forEach(button=>{button.textContent='♡ Merkliste ('+items.length+')';});
  }
  function toggle(id,name) {
    if(!valid(id)) return;
    const list=read();
    save(list.some(x=>x.id===id)?list.filter(x=>x.id!==id):[...list,{id,name:String(name||'Einzelstück').slice(0,250)}].slice(-200));
  }
  function open() {
    let dialog=document.getElementById('dp-favourites-dialog');
    if(!dialog){
      dialog=document.createElement('dialog');dialog.id='dp-favourites-dialog';dialog.setAttribute('aria-labelledby','dp-favourites-title');
      dialog.style.cssText='max-width:min(90vw,480px);width:100%;max-height:80vh;border:1px solid #c8d2c1;border-radius:16px;background:#faf8f3;color:#354333;padding:24px;z-index:2147483647';
      document.body.append(dialog);
    }
    function render(){
      dialog.replaceChildren();
      const heading=document.createElement('h2');heading.id='dp-favourites-title';heading.textContent='Deine gemerkten Stücke';
      const close=document.createElement('button');close.type='button';close.textContent='Schließen';close.onclick=()=>dialog.close();
      const hint=document.createElement('p');hint.textContent=temporary?'Speichern im Browser nicht möglich; die Liste gilt nur für diese Seite.':'Ohne Kundenkonto – nur in diesem Browser gespeichert. Merken ist keine Reservierung.';
      dialog.append(heading,close,hint);
      const items=read();
      if(!items.length){const empty=document.createElement('p');empty.textContent='Deine Merkliste ist noch leer.';dialog.append(empty);}
      for(const item of items){
        const row=document.createElement('div');row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid #d9e0d1';
        const link=document.createElement('a');link.href='/produkt/'+encodeURIComponent(item.id);link.textContent=item.name;
        const remove=document.createElement('button');remove.type='button';remove.textContent='Entfernen';remove.onclick=()=>{toggle(item.id,item.name);render();};
        row.append(link,remove);dialog.append(row);
      }
    }
    render();if(!dialog.open)dialog.showModal();
  }
  function tick() {
    document.querySelectorAll('[data-dp-reservation]').forEach(el=>{
      el.textContent=reservationText(el.dataset.dpReservation,el.dataset.dpOwn==='true');
    });
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest?.('[data-dp-favourite],[data-dp-favourites-open]');
    if(!button)return;e.preventDefault();e.stopPropagation();
    if(button.hasAttribute('data-dp-favourites-open'))open();
    else toggle(button.dataset.dpFavourite,button.dataset.dpName);
  });
  window.addEventListener('storage',e=>{if(e.key===key)sync();});
  window.DragemorGuest={sync,reservationText,tick};
  function init(){sync();tick();setInterval(tick,15000);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
