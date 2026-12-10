import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { usePrefersReducedMotion } from '@/lib/motion';

interface Star {
  x: number;
  y: number;
  z: number;
  r: number;
  tw: number;
}

/**
 * Fixed, non-interactive backdrop: drifting aurora blobs, a fading grid, a cursor aura and a
 * starfield canvas with depth parallax that links nearby stars to the cursor like a constellation.
 * The canvas pauses when the tab is hidden and is skipped entirely when motion is reduced.
 */
export function AmbientBackground({ intensity = 'full' }: { intensity?: 'full' | 'calm' }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || reduced) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let stars: Star[] = [];
    let raf = 0;
    let running = true;
    const mouse = { x: -9999, y: -9999, tx: 0, ty: 0, ox: 0, oy: 0 };
    let shooting: { x: number; y: number; vx: number; vy: number; life: number } | null = null;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(220, (w * h) / (intensity === 'calm' ? 14000 : 8000)));
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        z: Math.random() * 0.9 + 0.1,
        r: Math.random() * 1.1 + 0.2,
        tw: Math.random() * Math.PI * 2,
      }));
    };

    const onMove = (e: PointerEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.tx = (e.clientX / w - 0.5) * 2;
      mouse.ty = (e.clientY / h - 0.5) * 2;
    };
    const onLeave = () => {
      mouse.x = -9999;
      mouse.y = -9999;
    };
    const onVisibility = () => {
      running = document.visibilityState === 'visible';
      if (running && !raf) raf = requestAnimationFrame(draw);
    };

    const dark = () => document.documentElement.classList.contains('dark');

    function draw(t: number) {
      raf = 0;
      if (!running || !ctx) return;
      ctx.clearRect(0, 0, w, h);
      mouse.ox += (mouse.tx - mouse.ox) * 0.04;
      mouse.oy += (mouse.ty - mouse.oy) * 0.04;
      const isDark = dark();
      const base = isDark ? '226, 232, 255' : '70, 60, 160';
      const near: { x: number; y: number; d: number }[] = [];

      for (const s of stars) {
        const px = s.x - mouse.ox * 18 * s.z;
        const py = s.y - mouse.oy * 18 * s.z;
        const twinkle = 0.55 + 0.45 * Math.sin(t / 900 + s.tw);
        ctx.beginPath();
        ctx.arc(px, py, s.r * (0.6 + s.z), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${base}, ${(isDark ? 0.75 : 0.35) * twinkle * s.z})`;
        ctx.fill();
        const dx = px - mouse.x;
        const dy = py - mouse.y;
        const d = Math.hypot(dx, dy);
        if (d < 150) near.push({ x: px, y: py, d });
      }

      near.sort((a, b) => a.d - b.d);
      for (const p of near.slice(0, 7)) {
        const a = (1 - p.d / 150) * (isDark ? 0.55 : 0.35);
        const grad = ctx.createLinearGradient(mouse.x, mouse.y, p.x, p.y);
        grad.addColorStop(0, `rgba(34, 211, 238, ${a})`);
        grad.addColorStop(1, `rgba(124, 92, 255, ${a * 0.6})`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(mouse.x, mouse.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }

      if (!shooting && Math.random() < 0.0025) {
        shooting = { x: Math.random() * w * 0.7, y: Math.random() * h * 0.3, vx: 9, vy: 3.2, life: 1 };
      }
      if (shooting) {
        const s = shooting;
        const tail = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 12, s.y - s.vy * 12);
        tail.addColorStop(0, `rgba(255,255,255,${0.9 * s.life})`);
        tail.addColorStop(1, 'rgba(124,92,255,0)');
        ctx.strokeStyle = tail;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - s.vx * 12, s.y - s.vy * 12);
        ctx.stroke();
        s.x += s.vx;
        s.y += s.vy;
        s.life -= 0.012;
        if (s.life <= 0 || s.x > w + 100 || s.y > h + 100) shooting = null;
      }

      raf = requestAnimationFrame(draw);
    }

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reduced, intensity]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background">
      <div
        className={cn(
          'absolute -left-[15%] -top-[25%] h-[70vh] w-[70vw] rounded-full blur-[110px] animate-aurora',
          intensity === 'calm' ? 'opacity-[0.22]' : 'opacity-40',
        )}
        style={{ background: 'radial-gradient(closest-side, var(--aurora-1), transparent)' }}
      />
      <div
        className={cn(
          'absolute -right-[20%] top-[5%] h-[65vh] w-[60vw] rounded-full blur-[120px] animate-aurora [animation-delay:-7s]',
          intensity === 'calm' ? 'opacity-[0.16]' : 'opacity-30',
        )}
        style={{ background: 'radial-gradient(closest-side, var(--aurora-2), transparent)' }}
      />
      <div
        className={cn(
          'absolute -bottom-[30%] left-[20%] h-[60vh] w-[55vw] rounded-full blur-[120px] animate-aurora [animation-delay:-14s]',
          intensity === 'calm' ? 'opacity-[0.12]' : 'opacity-25',
        )}
        style={{ background: 'radial-gradient(closest-side, var(--aurora-3), transparent)' }}
      />
      <div className="absolute inset-0 bg-grid [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_75%)]" />
      <div
        className="absolute inset-0 transition-opacity duration-500"
        style={{
          background:
            'radial-gradient(600px circle at var(--cx, 50%) var(--cy, 30%), color-mix(in srgb, var(--aurora-1) 10%, transparent), transparent 60%)',
        }}
      />
      <canvas ref={canvasRef} className="absolute inset-0" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,var(--background)_100%)] opacity-70" />
    </div>
  );
}
