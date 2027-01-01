// Impide que la app se muestre dentro de otra página (protección frente a clickjacking).
// GitHub Pages no permite la cabecera frame-ancestors; esto cubre ese hueco.
if (window.top !== window.self) {
  document.documentElement.style.display = 'none';
  try { window.top.location.replace(window.location.href); } catch (e) { /* si el navegador lo bloquea, la página sigue oculta */ }
}
