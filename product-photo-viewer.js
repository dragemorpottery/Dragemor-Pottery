// Gemeinsamer Bildindex für die direkt sichtbare Galerie und die Vollbildansicht.
(() => {
  const link = document.getElementById("dp-full-photo-link");
  if (!link) return;
  const mainImage = link.querySelector("img");
  if (!mainImage) return;

  const stage = document.getElementById("dp-photo-stage");
  const prev = document.getElementById("dp-photo-prev");
  const next = document.getElementById("dp-photo-next");
  const count = document.getElementById("dp-photo-count");
  const thumbs = Array.from(document.querySelectorAll("[data-dp-photo-thumb]"));
  // Die serverseitig erzeugten Links verwenden dieselben stabilen Bild-URLs wie die Produktdaten.
  // Keine zusätzliche Abfrage der vollständigen (ggf. großen Base64-)Galerie nötig.
  const images = thumbs.length ? thumbs.map(thumb => thumb.href) : [link.href];
  let index = 0;

  const dialog = document.getElementById("dp-full-photo");
  const fullImage = document.getElementById("dp-full-image");
  const fullPrev = document.getElementById("dp-full-prev");
  const fullNext = document.getElementById("dp-full-next");
  const fullCount = document.getElementById("dp-full-count");
  const close = document.getElementById("dp-full-close");
  const canZoom = dialog && fullImage && fullPrev && fullNext && fullCount && close &&
    typeof dialog.showModal === "function";
  let previousOverflow = "";
  let touchStart = null;

  function setImage(element, src) {
    if (element.src !== src) element.src = src;
  }

  function render() {
    const src = images[index];
    setImage(mainImage, src);
    link.href = src;
    const label = "Foto " + (index + 1) + " von " + images.length;
    if (count) count.textContent = images.length > 1 ? label + " · " : "";
    thumbs.forEach((thumb, i) => {
      if (i === index) thumb.setAttribute("aria-current", "true");
      else thumb.removeAttribute("aria-current");
    });
    if (canZoom && dialog.open) {
      setImage(fullImage, src);
      fullCount.textContent = images.length > 1 ? label : "";
    }
  }

  function change(direction) {
    if (images.length < 2) return;
    index = (index + direction + images.length) % images.length;
    render();
  }

  function arrowKeys(event) {
    if (images.length < 2 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    change(event.key === "ArrowLeft" ? -1 : 1);
  }

  function ordinaryClick(event) {
    return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  }

  if (prev && next && images.length > 1) {
    prev.hidden = next.hidden = false;
    prev.addEventListener("click", () => change(-1));
    next.addEventListener("click", () => change(1));
  }
  if (stage) stage.addEventListener("keydown", arrowKeys);

  thumbs.forEach((thumb, i) => {
    thumb.addEventListener("click", event => {
      // Strg-/Cmd-Klick und andere Standardaktionen bleiben möglich.
      if (!ordinaryClick(event)) return;
      event.preventDefault();
      index = i;
      render();
    });
  });
  render();

  // Ohne native Dialog-Unterstützung bleibt der Link zum jeweiligen Foto nutzbar.
  if (!canZoom) return;
  fullPrev.hidden = fullNext.hidden = fullCount.hidden = images.length < 2;
  link.addEventListener("click", event => {
    if (!ordinaryClick(event)) return;
    event.preventDefault();
    previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    render();
    close.focus();
  });
  close.addEventListener("click", () => dialog.close());
  fullPrev.addEventListener("click", () => change(-1));
  fullNext.addEventListener("click", () => change(1));
  dialog.addEventListener("close", () => {
    document.body.style.overflow = previousOverflow;
    touchStart = null;
    link.focus({ preventScroll: true });
  });
  dialog.addEventListener("keydown", arrowKeys);

  fullImage.addEventListener("touchstart", event => {
    touchStart = event.touches.length === 1
      ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
  }, { passive: true });
  fullImage.addEventListener("touchcancel", () => { touchStart = null; }, { passive: true });
  fullImage.addEventListener("touchend", event => {
    const start = touchStart;
    touchStart = null;
    if (!start || !event.changedTouches.length) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - start.x, dy = end.clientY - start.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) change(dx < 0 ? 1 : -1);
  }, { passive: true });
})();
