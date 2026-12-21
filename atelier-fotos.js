// Dragemor Pottery – original atelier photographs.
(() => {
  const photos = {"portrait":"/bilder/atelier-optimiert/franca-natur.webp","hands":"/bilder/atelier-optimiert/haende-formen.webp","forest":"/bilder/atelier-optimiert/franca-wald.webp"};
  function applyPhoto(selector, src, alt, position) {
    const img = document.querySelector(selector);
    if (!img) return;
    img.src = src;
    img.alt = alt;
    img.style.objectPosition = position;
  }
  function install() {
    applyPhoto('#atelier-einblick .dp-home-personal-photos figure:first-child img', photos.portrait, 'Franca hält ein von Hand geformtes Tongefäß in der Natur', '50% 50%');
    applyPhoto('#atelier-einblick .dp-home-personal-photos figure:last-child img', photos.hands, 'Franca formt ein Gefäß frei mit ihren Händen', '50% 55%');
    applyPhoto('#ueber-mich .ueber-mich-portrait img', photos.forest, 'Franca in einem Moment der Ruhe an einem Baum', '50% 43%');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, {once:true});
  else install();
})();
