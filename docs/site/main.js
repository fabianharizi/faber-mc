// Faber landing page script. No build step and no libraries.
// What it does:
//  1. Picks the visitor's OS so the hero Download button gets the right file.
//  2. Asks GitHub for the newest release and points every download button at it (loadLatest).
//  3. Plays the How it works cursor walk-through and the Setup / Mods scenes once on screen, and again on hover.
(function () {
  'use strict';
  class Page {
    constructor() {
      // Fallback links: the last release known when this page was written. loadLatest() replaces them with the newest release on GitHub.
      const B = 'https://github.com/fabianharizi/faber-mc/releases/download/v0.1.0/';
      this.state = { os: 'Windows', rel: {
        ver: '0.1.0', relUrl: 'https://github.com/fabianharizi/faber-mc/releases/tag/v0.1.0',
        dlWinExe: B + 'Faber_0.1.0_x64-setup.exe', dlWinMsi: B + 'Faber_0.1.0_x64_en-US.msi',
        dlMacArm: B + 'Faber_0.1.0_aarch64.dmg', dlMacIntel: B + 'Faber_0.1.0_x64.dmg',
        dlAppImage: B + 'Faber_0.1.0_amd64.AppImage', dlDeb: B + 'Faber_0.1.0_amd64.deb', dlRpm: B + 'Faber-0.1.0-1.x86_64.rpm'
      } };
    }
    setState(patch) { Object.assign(this.state, patch); this.render(); }
    // Writes the current values into every element marked data-bind (text) or data-bind-href (link).
    render() {
      const v = this.renderVals();
      document.querySelectorAll('[data-bind]').forEach(el => { const k = el.getAttribute('data-bind'); if (k in v) el.textContent = v[k]; });
      document.querySelectorAll('[data-bind-href]').forEach(el => { const k = el.getAttribute('data-bind-href'); if (k in v && v[k]) el.setAttribute('href', v[k]); });
    }
    start() {
      try {
        const n = navigator, s = ((n.userAgentData && n.userAgentData.platform) || n.platform || n.userAgent || '').toLowerCase();
        const os = s.indexOf('mac') >= 0 ? 'macOS' : (s.indexOf('linux') >= 0 && s.indexOf('android') < 0) ? 'Linux' : 'Windows';
        this.state.os = os;
      } catch (e) {}
      this.render();
      this.loadLatest();
      setTimeout(() => this.dsAnim(), 60);
      setTimeout(() => this.howAnim(), 80);
    }
  loadLatest() {
    const KEY = 'faber-latest-release', apply = (r) => { if (r && r.ver) this.setState({ rel: Object.assign({}, this.state.rel, r) }); };
    try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); if (c && Date.now() - c.t < 3600e3) return apply(c.r); } catch (e) {}
    const pick = { dlWinExe: /x64-setup\.exe$/i, dlWinMsi: /\.msi$/i, dlMacArm: /aarch64\.dmg$/i, dlMacIntel: /x64\.dmg$/i,
      dlAppImage: /\.AppImage$/i, dlDeb: /\.deb$/i, dlRpm: /\.rpm$/i };
    fetch('https://api.github.com/repos/fabianharizi/faber-mc/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
      .then(res => res.ok ? res.json() : Promise.reject(res.status))
      .then(j => {
        const r = { ver: String(j.tag_name || '').replace(/^v/i, ''), relUrl: j.html_url };
        Object.keys(pick).forEach(k => { const a = (j.assets || []).find(x => pick[k].test(x.name)); if (a) r[k] = a.browser_download_url; });
        try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), r })); } catch (e) {}
        apply(r);
      })
      .catch(() => {});
  }  howAnim() {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const ol = document.getElementById('how-steps');
      if (!ol || !ol.animate) return;
      const q = s => ol.querySelector(s), cur = q('.h-cur'), rip = q('.h-rip');
      let live = [];
      const A = (el, kf, o) => { if (el) live.push(el.animate(kf, Object.assign({ fill: 'both', easing: 'ease-out' }, o))); };
      const pos = (el, dx, dy) => { const a = ol.getBoundingClientRect(), b = el.getBoundingClientRect(); return [b.left - a.left + b.width * (dx || 0.5), b.top - a.top + b.height * (dy || 0.5)]; };
      const run = () => {
        live.forEach(a => a.cancel()); live = [];
        const T = 7200, pts = [
          ['name', 700, 0.35], ['chip', 1900], ['create', 2700], ['cloud', 3700], ['play', 4900], ['copy', 5900]
        ].map(([k, t, dx]) => { const el = q('[data-h="' + k + '"]'); return { el, t, p: pos(el, dx) }; });
        const p0 = [pts[0].p[0] - 50, pts[0].p[1] + 60];
        const frames = [{ offset: 0, transform: `translate(${p0[0]}px,${p0[1]}px)`, opacity: 0 }, { offset: 200 / T, transform: `translate(${p0[0]}px,${p0[1]}px)`, opacity: 1 }];
        pts.forEach(({ t, p }) => {
          frames.push({ offset: (t - 120) / T, transform: `translate(${p[0]}px,${p[1]}px)`, opacity: 1, easing: 'ease-in-out' });
          frames.push({ offset: (t + 250) / T, transform: `translate(${p[0]}px,${p[1]}px)`, opacity: 1, easing: 'ease-in-out' });
          A(rip, [{ transform: `translate(${p[0]}px,${p[1]}px) scale(.3)`, opacity: .9 }, { transform: `translate(${p[0]}px,${p[1]}px) scale(1.5)`, opacity: 0 }], { duration: 450, delay: t, fill: 'none' });
        });
        const last = pts[pts.length - 1].p;
        frames.push({ offset: 6800 / T, transform: `translate(${last[0]}px,${last[1]}px)`, opacity: 1 });
        frames.push({ offset: 1, transform: `translate(${last[0] + 20}px,${last[1] + 30}px)`, opacity: 0 });
        frames.sort((a, b) => a.offset - b.offset);
        A(cur, frames, { duration: T, easing: 'linear' });
        const boing = (el, t) => A(el, [{ transform: 'scale(1)' }, { transform: 'scale(.86)', offset: .3 }, { transform: 'scale(1.1)', offset: .65 }, { transform: 'scale(1)' }], { duration: 420, delay: t, fill: 'none' });
        // card 1
        A(q('.h-name'), [{ maxWidth: '0ch' }, { maxWidth: '21ch' }], { duration: 900, delay: 800, easing: 'steps(21,end)' });
        A(q('.h-caret'), [{ opacity: 1 }, { opacity: 1, offset: .9 }, { opacity: 0 }], { duration: 1300, delay: 700 });
        A(q('.h-chip2'), [{ background: '#262626', borderColor: '#3a3a3a' }, { background: '#263a1f', borderColor: '#3c8527' }], { duration: 200, delay: 1920 });
        boing(q('.h-chip2'), 1900);
        A(q('.h-btn'), [{ transform: 'translateY(0)' }, { transform: 'translateY(3px)', offset: .4 }, { transform: 'translateY(0)' }], { duration: 260, delay: 2700, fill: 'none' });
        A(q('.h-ok1'), [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1.15)', offset: .7 }, { opacity: 1, transform: 'scale(1)' }], { duration: 380, delay: 2800 });
        // card 2
        A(q('.h-cloud'), [{ background: '#262626', borderColor: '#3a3a3a', boxShadow: '0 0 0 0 rgba(108,214,74,0.5)' }, { background: '#263a1f', borderColor: '#6cd64a', boxShadow: '0 0 0 1.2cqw rgba(108,214,74,0.22)' }], { duration: 300, delay: 3720 });
        boing(q('.h-cloud'), 3700);
        A(q('.h-lbls i'), [{ background: '#3a3a3a' }, { background: '#6cd64a' }], { duration: 200, delay: 3750 });
        A(q('.h-ok2'), [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1.15)', offset: .7 }, { opacity: 1, transform: 'scale(1)' }], { duration: 380, delay: 3900 });
        // card 3
        A(q('.h-play'), [{ opacity: 1, transform: 'scale(1)' }, { opacity: 1, transform: 'scale(.86)', offset: .4 }, { opacity: 0, transform: 'scale(.6)' }], { duration: 380, delay: 4900 });
        A(q('.h-dot'), [{ background: '#7a7a7a' }, { background: '#f2c94c', offset: .2 }, { background: '#f2c94c', offset: .7 }, { background: '#6cd64a' }], { duration: 800, delay: 4950 });
        A(q('.h-stbar'), [{ background: '#3a3a3a', width: '14cqw' }, { background: '#3a3a3a', width: '26cqw' }], { duration: 500, delay: 5250 });
        A(q('.h-addr'), [{ opacity: 0, transform: 'translateY(4cqw)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 360, delay: 5250, easing: 'cubic-bezier(.3,1.4,.5,1)' });
        A(q('.h-copy'), [{ transform: 'scale(1)' }, { transform: 'scale(.82)', offset: .4 }, { transform: 'scale(1)' }], { duration: 260, delay: 5900, fill: 'none' });
        A(q('.h-toast'), [{ opacity: 0, transform: 'translateY(2cqw)' }, { opacity: 1, transform: 'translateY(0)', offset: .12 }, { opacity: 1, transform: 'translateY(0)', offset: .85 }, { opacity: 0, transform: 'translateY(0)' }], { duration: 1300, delay: 6000 });
      };
      // hold the start state until the section is on screen
      run(); live.forEach(a => a.pause()); live.forEach(a => { a.currentTime = 0; });
      ol.addEventListener('mouseenter', run);
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { run(); io.disconnect(); } }, { threshold: 0.45 });
        io.observe(ol);
      } else run();
    } catch (e) {}
  }  dsAnim() {
    try {
      const stages = Array.from(document.querySelectorAll('.ds-stage'));
      const anims = st => (st.getAnimations ? st.getAnimations({ subtree: true }) : []).filter(a => a.effect && a.effect.getTiming().iterations === 1);
      const play = st => anims(st).forEach(a => { a.currentTime = 0; a.play(); });
      stages.forEach(st => {
        anims(st).forEach(a => { a.pause(); a.currentTime = 0; });
        const box = st.closest('.ds') || st;
        box.addEventListener('mouseenter', () => play(st));
        if ('IntersectionObserver' in window) {
          const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { play(st); io.disconnect(); } }, { threshold: 0.45 });
          io.observe(box);
        } else play(st);
      });
    } catch (e) {}
  }  renderVals() {
    const all = ['Windows', 'macOS', 'Linux'], os = this.state.os, others = all.filter(x => x !== os);
    const r = this.state.rel;
    const href = os === 'Windows' ? r.dlWinExe : os === 'Linux' ? r.dlAppImage : '#download';
    const early = /^0\./.test(r.ver) ? ', an early release' : '';
    return Object.assign({ os, other1: others[0], other2: others[1], heroHref: href, verNote: early }, r);
  }  }
  const go = () => new Page().start();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();
