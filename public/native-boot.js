// Keep this tiny bootstrap ES5-compatible so Android can report module load errors.
(function () {
  // A LAN page may lack randomUUID even if getRandomValues is available.
  if (!crypto.randomUUID) crypto.randomUUID = function () {
    var bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    return Array.from(bytes, function (n, i) {
      return ([4,6,8,10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0');
    }).join('');
  };
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nong)) {
    document.documentElement.classList.add('apple-touch');
    document.addEventListener('keydown', function (e) {
      if (!e.metaKey || e.isComposing) return;
      if (e.key === 'Enter' && e.target.matches('textarea[data-chat-draft]')) {
        e.preventDefault();e.target.form.requestSubmit();return;
      }
      if (document.querySelector('dialog[open]') || e.target.matches('textarea,input,select,[contenteditable]')) return;
      if (e.key.toLowerCase() === 'k') { e.preventDefault();var date = document.querySelector('[data-open-calendar]'); if (date) date.click(); }
    });
    function fitKeyboard() {
      var height = (window.visualViewport && window.visualViewport.height) || innerHeight;
      document.documentElement.style.setProperty('--visible-height', height + 'px');
      if (height < innerHeight - 120 && document.activeElement && document.activeElement.matches('input,textarea')) {
        document.activeElement.scrollIntoView({block:'nearest'});
      }
    }
    if (window.visualViewport) window.visualViewport.addEventListener('resize', fitKeyboard);
    fitKeyboard();
  }
  function report(message) {
    if (window.NongAndroid && typeof window.NongAndroid.reportError === 'function') {
      window.NongAndroid.reportError(String(message).slice(0, 1800));
    }
  }
  window.addEventListener('error', function (event) {
    var target = event.target;
    if (target && target !== window) report('资源加载失败: ' + (target.src || target.href || target.tagName));
    else report('脚本错误: ' + event.message + ' @ ' + (event.filename || '') + ':' + (event.lineno || ''));
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    report('启动异常: ' + String(event.reason && event.reason.message || event.reason || 'unknown'));
  });
})();
