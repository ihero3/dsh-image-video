(function () {
  'use strict';

  var doc = document.documentElement;
  var nav = document.getElementById('nav');
  var progress = document.getElementById('progress');

  function onScroll() {
    var y = window.scrollY || window.pageYOffset;
    if (nav) nav.classList.toggle('scrolled', y > 24);

    if (progress) {
      var max = document.body.scrollHeight - window.innerHeight;
      var pct = max > 0 ? Math.min(100, (y / max) * 100) : 0;
      progress.style.width = pct + '%';
    }
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Tabs
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab[data-tab]'));
  var panels = Array.prototype.slice.call(document.querySelectorAll('.mode-panel'));

  function activate(tab) {
    var key = tab.getAttribute('data-tab');
    tabs.forEach(function (t) {
      var active = t === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
      t.setAttribute('tabindex', active ? '0' : '-1');
    });
    panels.forEach(function (p) {
      p.classList.toggle('active', p.id === 'mode-' + key);
    });
  }

  tabs.forEach(function (tab, index) {
    tab.setAttribute('tabindex', tab.classList.contains('active') ? '0' : '-1');
    tab.addEventListener('click', function () { activate(tab); });
    tab.addEventListener('keydown', function (event) {
      var next = null;
      if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
      if (event.key === 'ArrowLeft') next = tabs[(index - 1 + tabs.length) % tabs.length];
      if (next) {
        event.preventDefault();
        activate(next);
        next.focus();
      }
    });
  });

  // Reveal on scroll
  var revealEls = Array.prototype.slice.call(document.querySelectorAll('.reveal'));

  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });

    revealEls.forEach(function (el) { observer.observe(el); });

    // Safety net: never leave content hidden if the observer misses.
    window.setTimeout(function () {
      revealEls.forEach(function (el) { el.classList.add('in'); });
    }, 2500);
  } else {
    revealEls.forEach(function (el) { el.classList.add('in'); });
  }

  // Respect reduced motion
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) {
    doc.classList.remove('js');
    revealEls.forEach(function (el) { el.classList.add('in'); });
  }
})();

// Theme toggle: dark (黑天) / light (白天), remembered locally.
(function () {
  var doc = document.documentElement;
  var toggle = document.getElementById('themeToggle');
  if (!toggle) return;
  function label(theme) {
    return theme === 'light' ? '切换到黑天模式' : '切换到白天模式';
  }
  function apply(theme) {
    doc.setAttribute('data-theme', theme);
    var text = label(theme);
    toggle.setAttribute('aria-label', text);
    toggle.setAttribute('title', text);
  }
  apply(doc.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  toggle.addEventListener('click', function () {
    var next = doc.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    apply(next);
    try { localStorage.setItem('sanshi-theme', next); } catch (e) {}
  });
})();
