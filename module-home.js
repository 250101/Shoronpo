(function () {
  'use strict';
  const home = document.getElementById('moduleHome');
  const logo = document.getElementById('moduleLogo');
  const choices = document.getElementById('moduleChoices');
  const motion = document.getElementById('moduleMotion');
  const pause = document.getElementById('modulePause');
  const bob = logo.querySelector('.module-logo-float');
  const tilt = logo.querySelector('.module-logo-tilt');
  const depth = logo.querySelector('.module-logo-depth');
  const image = logo.querySelector('img');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fine = window.matchMedia('(any-pointer: fine)');
  let active = false;
  let visible = false;
  let ready = false;
  let paused = false;
  let frame = null;
  let phase = 0;
  let previousTime = null;

  for (let layer = 1; layer <= 12; layer++) {
    const slice = document.createElement('i');
    slice.style.setProperty('--depth', `-${layer * 1.8}px`);
    depth.append(slice);
  }

  function draw() {
    const y = -8 * (1 - Math.cos(phase * 2 * Math.PI / 7000));
    bob.style.transform = `translateY(${y}px)`;
  }

  function tick(time) {
    if (previousTime !== null) phase = (phase + time - previousTime) % 7000;
    previousTime = time;
    draw();
    frame = requestAnimationFrame(tick);
  }

  function resetTilt() {
    for (const axis of ['x', 'y', 'z']) tilt.style.removeProperty('--logo-r' + axis);
  }

  function syncMotion() {
    motion.hidden = !active || reduced.matches || !ready;
    if (active && visible && ready && !paused && !reduced.matches && !document.hidden) {
      if (frame === null) frame = requestAnimationFrame(tick);
    } else {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      previousTime = null;
      if (reduced.matches) bob.style.removeProperty('transform');
      resetTilt();
    }
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncMotion();
  }).observe(home);
  document.addEventListener('visibilitychange', syncMotion);
  reduced.addEventListener('change', syncMotion);
  Promise.allSettled([image.decode(), document.fonts.ready]).then(() => {
    ready = image.naturalWidth > 0;
    syncMotion();
  });

  home.addEventListener('pointermove', (event) => {
    if (frame === null || !fine.matches || event.pointerType !== 'mouse') return;
    const rect = home.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - .5;
    const y = (event.clientY - rect.top) / rect.height - .5;
    tilt.style.setProperty('--logo-rx', `${-y * 8}deg`);
    tilt.style.setProperty('--logo-ry', `${x * 12}deg`);
    tilt.style.setProperty('--logo-rz', `${x * 4.8}deg`);
  });
  home.addEventListener('pointerleave', resetTilt);

  function setExpanded(expanded) {
    choices.hidden = !expanded;
    logo.setAttribute('aria-expanded', String(expanded));
  }
  logo.addEventListener('click', () => setExpanded(choices.hidden));
  home.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || choices.hidden) return;
    setExpanded(false);
    logo.focus();
  });
  pause.addEventListener('click', () => {
    paused = !paused;
    pause.textContent = paused ? 'Reanudar animación' : 'Pausar animación';
    syncMotion();
  });
  document.getElementById('moduleReplay').addEventListener('click', () => {
    phase = 0;
    previousTime = null;
    draw();
    if (paused) pause.click();
  });

  window.ShoronpoHome = {
    setActive(next) {
      if (active === next) return;
      active = next;
      home.hidden = !active;
      setExpanded(false);
      syncMotion();
    }
  };
})();
