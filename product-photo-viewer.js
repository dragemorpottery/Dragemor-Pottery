// Fullscreen product photos on individual, shareable product pages.
(() => {
  const link = document.getElementById("dp-full-photo-link");
  const dialog = document.getElementById("dp-full-photo");
  if (!link || !dialog || typeof dialog.showModal !== "function") return;
  const image = document.getElementById("dp-full-image");
  const prev = document.getElementById("dp-full-prev");
  const next = document.getElementById("dp-full-next");
  const count = document.getElementById("dp-full-count");
  const close = document.getElementById("dp-full-close");
  let images = [link.href], index = 0, pending = null, loaded = false, touchStart = null;
  let previousOverflow = "";
  const normalise = value => {
    if (typeof value !== "string") return null;
    if (/^data:image\/(?:jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/=\r\n]+$/i.test(value)) return value;
    if (/^\/?bilder\/[a-zA-Z0-9_.\/-]+$/.test(value) && !value.includes("..")) return "/" + value.replace(/^\//,"");
    return null;
  };
  function render() {
    image.src = images[index];
    prev.hidden = next.hidden = images.length < 2;
    count.hidden = images.length < 2;
    count.textContent = images.length > 1 ? `Foto ${index+1} von ${images.length}` : "";
  }
  function change(direction) {
    if (!dialog.open || images.length < 2) return;
    index = (index + direction + images.length) % images.length;
    render();
  }
  async function loadGallery() {
    if (loaded || Number(link.dataset.imageCount) < 2 || pending) return;
    pending = (async () => {
      try {
        const response = await fetch("/api/products?id=" + encodeURIComponent(link.dataset.product), {cache:"no-store"});
        if (!response.ok) return;
        const data = await response.json();
        if (data.product_id !== link.dataset.product || !Array.isArray(data.images)) return;
        const valid = data.images.map(normalise).filter(Boolean);
        if (!valid.length) return;
        images = valid;
        index = 0;
        loaded = true;
        if (dialog.open) render();
      } catch (error) {
        console.warn("Weitere Produktfotos konnten nicht geladen werden.", error);
      }
    })();
    await pending;
    pending = null;
  }
  link.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    render();
    dialog.showModal();
    close.focus();
    void loadGallery();
  });
  close.addEventListener("click", () => dialog.close());
  prev.addEventListener("click", () => change(-1));
  next.addEventListener("click", () => change(1));
  dialog.addEventListener("close", () => {
    document.body.style.overflow = previousOverflow;
    touchStart = null;
    link.href = images[index];
    const thumbnail = link.querySelector("img");
    if (thumbnail) thumbnail.src = images[index];
    link.focus({preventScroll:true});
  });
  dialog.addEventListener("keydown", event => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      change(event.key === "ArrowLeft" ? -1 : 1);
    }
  });
  image.addEventListener("touchstart", event => {
    touchStart = event.touches.length === 1 ? {x:event.touches[0].clientX,y:event.touches[0].clientY} : null;
  }, {passive:true});
  image.addEventListener("touchcancel", () => {touchStart=null;});
  image.addEventListener("touchend", event => {
    const start = touchStart;
    touchStart = null;
    if (!start || !event.changedTouches.length) return;
    const end = event.changedTouches[0], dx=end.clientX-start.x,dy=end.clientY-start.y;
    if (Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.5) change(dx<0?1:-1);
  }, {passive:true});
})();
