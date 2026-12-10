import { useEffect, useRef, useState } from 'react';

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED_QUERY).matches;
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const mq = window.matchMedia?.(REDUCED_QUERY);
    if (!mq) return;
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

let installed = false;

/**
 * One passive pointer listener for the whole app:
 * - sets --cx / --cy (viewport px) on <html> for the cursor aura;
 * - sets --mx / --my (local px) on the hovered `.spotlight` element.
 * Writes are batched into one animation frame.
 */
export function installPointerTracker(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  let frame = 0;
  let last: PointerEvent | null = null;
  const root = document.documentElement;
  const apply = () => {
    frame = 0;
    const e = last;
    if (!e) return;
    root.style.setProperty('--cx', `${e.clientX}px`);
    root.style.setProperty('--cy', `${e.clientY}px`);
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('.spotlight') : null;
    if (target) {
      const r = target.getBoundingClientRect();
      target.style.setProperty('--mx', `${e.clientX - r.left}px`);
      target.style.setProperty('--my', `${e.clientY - r.top}px`);
    }
  };
  window.addEventListener(
    'pointermove',
    (e) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    },
    { passive: true },
  );
}

/** Animated count-up for numbers; jumps straight to the value when motion is reduced. */
export function useCountUp(value: number, durationMs = 900): number {
  const reduced = prefersReducedMotion();
  const [display, setDisplay] = useState(reduced ? value : 0);
  const fromRef = useRef(0);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const from = fromRef.current;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 4);
      setDisplay(from + (value - from) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs]);
  return reduced ? value : display;
}

/** 3D tilt toward the cursor. Returns handlers to spread on the element. */
export function useTilt<T extends HTMLElement>(maxDeg = 7) {
  const ref = useRef<T>(null);
  const onPointerMove = (e: React.PointerEvent<T>) => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(900px) rotateX(${(-py * maxDeg).toFixed(2)}deg) rotateY(${(px * maxDeg).toFixed(2)}deg) translateY(-2px)`;
  };
  const onPointerLeave = () => {
    if (ref.current) ref.current.style.transform = '';
  };
  return { ref, onPointerMove, onPointerLeave };
}
