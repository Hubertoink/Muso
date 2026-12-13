'use strict';

function bindBackNavigation(back) {
  // Some mouse drivers send browser navigation directly instead of DOM buttons.
  // Keep a single same-document step available for the webview to go back to.
  function armBackNavigation() {
    if (!history.state?.musoBack) history.pushState({musoBack:true}, '');
  }
  armBackNavigation();
  window.addEventListener('popstate', () => {
    armBackNavigation();
    back();
  });

  // Capture before outside-click handlers can dismiss the top layer. Only one
  // event per press performs navigation, even when the engine also sends auxclick.
  const backEvent = 'onauxclick' in window ? 'auxclick' : 'mouseup';
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick']) {
    window.addEventListener(type, e => {
      if (e.button !== 3) return;
      if (type !== 'pointerdown') e.preventDefault();
      e.stopPropagation();
      if (type === backEvent) back();
    }, true);
  }
  window.addEventListener('keydown', e => {
    if (e.key !== 'BrowserBack' && e.key !== 'GoBack' &&
        !(e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'ArrowLeft')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) back();
  }, true);
}
