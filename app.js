(() => {
  'use strict';

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* footer year */
  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  /* mobile nav */
  const siteHeader = document.querySelector('.site-header');
  const navToggle = document.querySelector('.nav-toggle');
  const siteNav = document.getElementById('siteNav');
  if (siteHeader && navToggle && siteNav) {
    const setNav = (open) => {
      siteHeader.classList.toggle('nav-open', open);
      navToggle.setAttribute('aria-expanded', String(open));
      navToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    };
    navToggle.addEventListener('click', () => setNav(!siteHeader.classList.contains('nav-open')));
    siteNav.addEventListener('click', (e) => { if (e.target.closest('a')) setNav(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && siteHeader.classList.contains('nav-open')) { setNav(false); navToggle.focus(); }
    });
    window.addEventListener('resize', () => { if (window.innerWidth > 900) setNav(false); });
  }

  /* scroll progress */
  const progressBar = document.querySelector('.scroll-progress i');
  if (progressBar) {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const pct = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      progressBar.style.transform = `scaleX(${pct.toFixed(4)})`;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
  }

  /* reveal on scroll */
  const revealEls = Array.from(document.querySelectorAll('.reveal'));
  if ('IntersectionObserver' in window && revealEls.length && !reduced) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const el = entry.target;
          const group = Array.from(el.parentElement ? el.parentElement.querySelectorAll(':scope > .reveal') : []);
          const idx = Math.max(0, group.indexOf(el));
          el.style.transitionDelay = `${Math.min(idx, 6) * 70}ms`;
          el.classList.add('in');
          io.unobserve(el);
        });
      },
      { threshold: 0.14, rootMargin: '0px 0px -8% 0px' },
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('in'));
  }

  /* tabs */
  document.querySelectorAll('[data-tabs]').forEach((root) => {
    const btns = Array.from(root.querySelectorAll('.tab-btn'));
    const panels = Array.from(root.querySelectorAll('.tab-panel'));
    const activate = (btn) => {
      const key = btn.dataset.tab;
      btns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
        b.tabIndex = active ? 0 : -1;
      });
      panels.forEach((p) => {
        const show = p.dataset.panel === key;
        p.classList.toggle('is-active', show);
        if (show) p.removeAttribute('hidden');
        else p.setAttribute('hidden', '');
      });
    };
    btns.forEach((btn, i) => {
      btn.addEventListener('click', () => activate(btn));
      btn.addEventListener('keydown', (e) => {
        let next = null;
        if (e.key === 'ArrowRight') next = btns[(i + 1) % btns.length];
        else if (e.key === 'ArrowLeft') next = btns[(i - 1 + btns.length) % btns.length];
        else if (e.key === 'Home') next = btns[0];
        else if (e.key === 'End') next = btns[btns.length - 1];
        if (!next) return;
        e.preventDefault();
        activate(next);
        next.focus();
      });
    });
  });

  /* copy buttons */
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.code-wrap');
      const pre = wrap ? wrap.querySelector('pre') : null;
      if (!pre) return;
      const text = pre.innerText.replace(/\n?Copy\s*$/i, '');
      const done = () => {
        const old = btn.textContent;
        btn.textContent = 'Copied';
        setTimeout(() => {
          btn.textContent = old;
        }, 1300);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(pre.innerText).then(done, done);
      } else {
        done();
      }
    });
  });

  /* hero reel loop */
  const reel = document.getElementById('heroReel');
  if (reel) {
    const plateText = document.getElementById('reelPlateText');
    const plate = document.getElementById('reelPlate');
    const bar = document.getElementById('reelBar');
    const label = document.getElementById('reelLabel');
    const skillName = document.getElementById('reelSkillName');
    const captionEl = document.getElementById('reelCaption');
    const words = ['GROW', 'HOOK', 'EDIT', 'SHIP'];
    const labels = ['gold-hour type', 'word-by-word', 'cut the pauses', 'mix the sound'];
    const palettes = [
      { name: 'AURORA', plateBg: '#0E1A1E', plateFg: '#E8C468', capBg: '#0E1A1E', capFg: '#FAF3E3', hl: '#E8C468', labelBg: '#E8C468', labelInk: '#0A1014', paper: '#FAF3E3' },
      { name: 'BILLBOARD', plateBg: '#111114', plateFg: '#F5F1E8', capBg: '#111114', capFg: '#FFFFFF', hl: '#FFD400', labelBg: '#FFD400', labelInk: '#0B0B0F', paper: '#F5F1E8' },
      { name: 'ECLIPSE', plateBg: '#050914', plateFg: '#3B7BFF', capBg: '#050914', capFg: '#EAF1FF', hl: '#3B7BFF', labelBg: '#3B7BFF', labelInk: '#050914', paper: '#EAF1FF' },
      { name: 'RETRO', plateBg: '#FF3D9A', plateFg: '#2EE6FF', capBg: '#FF3D9A', capFg: '#FFF3D6', hl: '#2EE6FF', labelBg: '#2EE6FF', labelInk: '#120A24', paper: '#FFF3D6' },
    ];
    const spans = captionEl ? Array.from(captionEl.querySelectorAll('span')) : [];
    let phase = -1;
    let wordIdx = 0;

    const applyPalette = (p) => {
      reel.style.setProperty('--rp-plate-bg', p.plateBg);
      reel.style.setProperty('--rp-plate-fg', p.plateFg);
      reel.style.setProperty('--rp-cap-bg', p.capBg);
      reel.style.setProperty('--rp-cap-fg', p.capFg);
      reel.style.setProperty('--rp-hl', p.hl);
      reel.style.setProperty('--rp-label-bg', p.labelBg);
      reel.style.setProperty('--rp-label-ink', p.labelInk);
      reel.style.setProperty('--rp-paper', p.paper);
      if (skillName) skillName.textContent = p.name;
    };

    const setPhase = (next) => {
      phase = next;
      const p = palettes[phase % palettes.length];
      applyPalette(p);
      const w = words[phase % words.length];
      if (plateText) plateText.textContent = w;
      if (plate) {
        plate.classList.remove('show');
        void plate.offsetWidth;
        plate.classList.add('show');
      }
      if (bar) {
        bar.classList.remove('show');
        void bar.offsetWidth;
        bar.classList.add('show');
      }
      if (label) {
        label.textContent = labels[phase % labels.length];
        label.classList.remove('show');
        void label.offsetWidth;
        label.classList.add('show');
      }
    };

    setPhase(0);
    if (!reduced) reel.classList.add('playing');

    setInterval(() => {
      wordIdx = (wordIdx + 1) % Math.max(1, spans.length);
      spans.forEach((s, i) => s.classList.toggle('on', i === wordIdx));
    }, 480);
    spans.forEach((s, i) => s.classList.toggle('on', i === 0));

    setInterval(() => setPhase(phase + 1), 2600);
  }

  /* editor sequence */
  const editor = document.getElementById('editor');
  const steps = Array.from(document.querySelectorAll('#steps li'));
  const editorDone = document.getElementById('editorDone');
  const replayBtn = document.getElementById('replayBtn');
  const STEP_TIMES = [350, 850, 1450, 2050, 2850, 3550, 4150];
  let timers = [];

  const clearTimers = () => {
    timers.forEach((t) => clearTimeout(t));
    timers = [];
  };

  const runSequence = () => {
    clearTimers();
    steps.forEach((li) => li.classList.remove('run', 'done'));
    if (editorDone) editorDone.classList.remove('show');
    if (editor) {
      editor.classList.remove('playing');
      void editor.offsetWidth;
      if (!reduced) editor.classList.add('playing');
    }
    steps.forEach((li, i) => {
      timers.push(setTimeout(() => li.classList.add('run'), STEP_TIMES[i]));
      timers.push(setTimeout(() => {
        li.classList.remove('run');
        li.classList.add('done');
        if (i === steps.length - 1 && editorDone) editorDone.classList.add('show');
      }, STEP_TIMES[i] + (i === steps.length - 1 ? 520 : 460)));
    });
  };

  if (editor && steps.length) {
    if ('IntersectionObserver' in window && !reduced) {
      const seen = new WeakSet();
      const eio = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting && !seen.has(entry.target)) {
              seen.add(entry.target);
              runSequence();
              eio.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.3 },
      );
      eio.observe(editor);
    } else {
      runSequence();
    }
    if (replayBtn) replayBtn.addEventListener('click', runSequence);
  }
})();
