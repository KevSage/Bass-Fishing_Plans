// src/features/conditions/SceneCanvas.tsx
//
// Live weather over the Conditions scene (adapted from ChatGPT's Clarity-Forecast prototype,
// Dec 28 2026): light playing on the water, drifting mist and rain with ripples, all driven
// by the readings (motion.ts). Draws effects only, over the illustration, on a transparent
// canvas. ~24 fps, paused when off screen, in the background or with motion off; a still
// frame then. The scenes share one composition: the waterline sits at ~68% of the height.

import { useEffect, useRef } from "react";
import type { Motion } from "./motion";

const WATERLINE = 0.68;
const SUN_X = 0.47;           // the sun path on sunrise/sunset plates
const FPS = 24;

// Stable pseudo-random points (same pattern every time; no flicker between renders)
const PTS: [number, number, number, number][] = (() => {
  let seed = 23;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return Array.from({ length: 650 }, () => [r(), r(), r(), r()]);
})();

function hazeSprite(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 100;
  const g = c.getContext("2d")!;
  for (const [a, b, d] of PTS.slice(0, 140)) {
    const gr = g.createRadialGradient(a * 1024, b * 45 + 26, 0, a * 1024, b * 45 + 26, d * 38 + 10);
    gr.addColorStop(0, "rgba(230,243,255,0.25)");
    gr.addColorStop(1, "rgba(230,243,255,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 1024, 100);
  }
  return c;
}

export function SceneCanvas({ motion, live }: { motion: Motion; live: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const m = useRef(motion);
  m.current = motion;

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const haze = hazeSprite();
    let W = 0, H = 0, raf = 0, prior = 0, acc = 0, t = 0, waves = 0;
    let visible = true;

    const size = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = r.width; H = r.height;
      c.width = Math.max(1, Math.round(W * dpr));
      c.height = Math.max(1, Math.round(H * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      const mo = m.current;
      ctx.clearRect(0, 0, W, H);
      const shore = H * WATERLINE, deep = H - shore;
      const sx = W / 820;                                  // the prototype's 820 px plate
      // Light on the water: perspective-scaled glints that drift and twinkle
      const n = Math.round(460 * (0.45 + 0.55 * mo.glint));
      for (let i = 0; i < n; i++) {
        const [a, b, d, e] = PTS[i];
        const depth = b * b, phase = waves * (0.6 + e) + d * 64;
        const xx = ((a * 865 + waves * (1 + depth * 4)) % 865 - 25) * sx;
        const yy = shore + depth * deep * 0.97 + Math.sin(phase * 0.65) * depth * 2;
        const hot = mo.warm && Math.abs(xx - W * SUN_X) < (18 + depth * 115) * sx;
        ctx.fillStyle = hot ? "#ffe9ba" : i % 4 ? "#d6f3ff" : "#001323";
        ctx.globalAlpha = (hot ? 0.53 : mo.night ? 0.1 : 0.17) * mo.glint * Math.pow(0.5 + 0.5 * Math.sin(phase + Math.sin(xx * 0.02)), 3);
        ctx.fillRect(xx, yy, (3 + depth * 29) * (0.4 + d) * sx, 0.55 + depth * 1.3);
      }
      // Mist: a light veil and three drifting bands over the far shore
      if (mo.mist > 0) {
        ctx.globalAlpha = mo.mist * (mo.night ? 0.16 : 0.32);
        ctx.fillStyle = "#cbd8e1";
        ctx.fillRect(0, 0, W, H);
        for (let k = 0; k < 3; k++) {
          ctx.globalAlpha = mo.mist * (mo.night ? 0.2 : 0.5);
          const shift = ((t * (8 + k * 6 + mo.wind)) + 310 * k) % 1024;
          for (const a of [shift, shift - 1024]) {
            ctx.drawImage(haze, a * sx, shore - H * 0.25 + k * H * 0.04 + 6 * Math.sin(t * 0.5 + k), 1024 * sx, (106 - k * 14) * sx);
          }
        }
      }
      // Rain: streaks that lean with the wind, rings on the water
      if (mo.rain > 0) {
        ctx.strokeStyle = "#e1f6ff";
        ctx.lineWidth = 1.1;
        const drops = Math.round(mo.rain * 530);
        for (let i = 0; i < drops; i++) {
          const [a, b, d, e] = PTS[i];
          const v = (b + t * (1.25 + d * 1.45)) % 1;
          const xx = ((a * 960 + v * mo.wind * 6) % 960 - 110) * sx, yy = v * (H + 40) - 26;
          ctx.globalAlpha = (0.085 + d * 0.23) * (mo.night ? 0.65 : 1);
          ctx.beginPath();
          ctx.moveTo(xx, yy);
          ctx.lineTo(xx + mo.wind * 0.033 * (9 + 21 * d) * sx, yy + (9 + 21 * d) * sx * 1.2);
          ctx.stroke();
          if (i < mo.rain * 105) {
            const life = (e + t * (1 + d)) % 1;
            ctx.globalAlpha = (1 - life) * 0.42;
            ctx.beginPath();
            ctx.ellipse(a * W, shore + b * deep * 0.95, life * (3 + 11 * b) * sx * 1.4, life * (0.6 + 2 * b) * sx * 1.4, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - prior) / 1000);
      prior = now;
      acc += dt;
      if (acc >= 1 / FPS) {
        t += acc;
        waves += acc * (1 + m.current.wind * 0.13);
        acc = 0;
        draw();
      }
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      if (live && visible && !document.hidden) { prior = performance.now(); raf = requestAnimationFrame(loop); }
      else draw();      // a still frame
    };

    size();
    draw();
    start();
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); });
    io.observe(c);
    const ro = new ResizeObserver(() => { size(); draw(); });
    ro.observe(c);
    document.addEventListener("visibilitychange", start);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", start);
    };
  }, [live]);

  return <canvas ref={ref} className="c2-cpro__fx" aria-hidden />;
}
