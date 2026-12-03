"use client";

import { useEffect, useRef } from "react";

type Node = { x: number; y: number; vx: number; vy: number; born: number; glow: number };
type Pulse = { a: number; b: number; t: number; speed: number };

const LINK = 140; // max edge length, px
const BLOOM = 1400; // ms for the network to grow on load
const POINTER_RADIUS = 180;

/**
 * Decorative neural network: grows once on load, drifts, brightens near the pointer
 * and fires signal pulses — many while `active` (the agent is thinking), few when idle.
 * Each change of `signal` fires a burst (e.g. a keystroke); `opening` dives into the network.
 * Colors come from CSS variables (--syn-node, --syn-line, --syn-spark as "r g b").
 */
export function Synapses({
  active = false,
  signal = 0,
  opening = false,
  className,
}: {
  active?: boolean;
  signal?: number;
  opening?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  const openedAtRef = useRef<number | null>(null);
  const burstRef = useRef<() => void>(() => {});

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    if (signal) burstRef.current();
  }, [signal]);

  useEffect(() => {
    openedAtRef.current = opening ? performance.now() : null;
  }, [opening]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const css = getComputedStyle(canvas);
    const rgb = (name: string) => `rgb(${css.getPropertyValue(name).trim() || "255 255 255"})`;
    const NODE = rgb("--syn-node");
    const LINE = rgb("--syn-line");
    const SPARK = rgb("--syn-spark");

    let w = 0;
    let h = 0;
    let nodes: Node[] = [];
    let pulses: Pulse[] = [];
    let start = performance.now();
    let seeded = false;
    let raf = 0;
    let dpr = 1;
    const pointer = { x: -1e4, y: -1e4 };

    function seed() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas!.getBoundingClientRect();
      w = rect.width;
      h = rect.height;
      canvas!.width = Math.round(w * dpr);
      canvas!.height = Math.round(h * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

      const count = Math.max(28, Math.min(120, Math.round((w * h) / 8000)));
      const ox = w * 0.3;
      const oy = h * 0.45;
      const far = Math.hypot(w, h) || 1;
      nodes = Array.from({ length: count }, () => {
        const x = Math.random() * w;
        const y = Math.random() * h;
        return {
          x,
          y,
          vx: (Math.random() - 0.5) * 0.14,
          vy: (Math.random() - 0.5) * 0.14,
          born: (Math.hypot(x - ox, y - oy) / far) * BLOOM, // grows outward from one point
          glow: 0,
        };
      });
      pulses = [];
      if (seeded) start = -1e9; // a resize redraws, it doesn't replay the bloom
      seeded = true;
    }

    const life = (n: Node, t: number) => Math.min(1, Math.max(0, (t - n.born) / 600));
    const nearPointer = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x - pointer.x, y - pointer.y) / POINTER_RADIUS);

    function neighbour(i: number, except = -1): number {
      const n = nodes[i];
      const options: number[] = [];
      nodes.forEach((m, j) => {
        if (j !== i && j !== except && Math.hypot(m.x - n.x, m.y - n.y) < LINK) options.push(j);
      });
      return options.length ? options[Math.floor(Math.random() * options.length)] : -1;
    }

    function fire(from: number, except = -1) {
      const to = neighbour(from, except);
      if (to >= 0 && pulses.length < 160) pulses.push({ a: from, b: to, t: 0, speed: 0.025 + Math.random() * 0.03 });
    }

    burstRef.current = () => {
      if (reduce || !nodes.length) return;
      const from = Math.floor(Math.random() * nodes.length);
      nodes[from].glow = 1;
      for (let k = 0; k < 3; k++) fire(from);
    };

    let energy = 0; // eases towards 1 while thinking, so the network brightens and dims smoothly

    function draw(now: number) {
      const t = now - start;
      const openedAt = openedAtRef.current;
      const busy = activeRef.current || openedAt !== null;
      energy += ((busy ? 1 : 0) - energy) * (reduce ? 1 : 0.05);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.clearRect(0, 0, w, h);

      // "Opening the mind": zoom into the centre of the network, accelerating.
      if (openedAt !== null) {
        const p = Math.min(1, (now - openedAt) / 1100);
        const s = 1 + p * p * p * 5;
        const cx = w / 2;
        const cy = h / 2;
        ctx!.setTransform(dpr * s, 0, 0, dpr * s, dpr * cx * (1 - s), dpr * cy * (1 - s));
        if (Math.random() < 0.9) fire(Math.floor(Math.random() * nodes.length));
      }

      if (!reduce) {
        for (const n of nodes) {
          n.x += n.vx;
          n.y += n.vy;
          if (n.x < 0 || n.x > w) n.vx *= -1;
          if (n.y < 0 || n.y > h) n.vy *= -1;
          n.glow *= 0.95;
        }
        if (t > BLOOM && Math.random() < (busy ? 0.75 : 0.025)) fire(Math.floor(Math.random() * nodes.length));
      }

      // Edges grow from both ends while their nodes are being born.
      ctx!.strokeStyle = LINE;
      ctx!.lineWidth = 1 + energy * 0.5;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        const la = life(a, t);
        if (!la) continue;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d >= LINK) continue;
          const grow = Math.min(la, life(b, t));
          if (!grow) continue;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          ctx!.globalAlpha = (1 - d / LINK) * (0.34 + nearPointer(mx, my) * 0.5 + energy * 0.35) * grow;
          ctx!.beginPath();
          ctx!.moveTo(mx - ((b.x - a.x) / 2) * grow, my - ((b.y - a.y) / 2) * grow);
          ctx!.lineTo(mx + ((b.x - a.x) / 2) * grow, my + ((b.y - a.y) / 2) * grow);
          ctx!.stroke();
        }
      }

      // Signal pulses travel along edges and may hop on to the next node.
      ctx!.fillStyle = SPARK;
      pulses = pulses.filter((p) => {
        p.t += p.speed;
        const a = nodes[p.a];
        const b = nodes[p.b];
        if (p.t >= 1) {
          b.glow = 1;
          if (Math.random() < (busy ? 0.8 : 0.45)) fire(p.b, p.a);
          return false;
        }
        const x = a.x + (b.x - a.x) * p.t;
        const y = a.y + (b.y - a.y) * p.t;
        if (energy > 0.05) {
          // while thinking, the path a signal has travelled lights up behind it
          ctx!.strokeStyle = SPARK;
          ctx!.globalAlpha = 0.55 * energy;
          ctx!.beginPath();
          ctx!.moveTo(a.x, a.y);
          ctx!.lineTo(x, y);
          ctx!.stroke();
        }
        ctx!.globalAlpha = 0.25 + energy * 0.15;
        ctx!.beginPath();
        ctx!.arc(x, y, 5 + energy * 4, 0, Math.PI * 2);
        ctx!.fill();
        ctx!.globalAlpha = 0.95;
        ctx!.beginPath();
        ctx!.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx!.fill();
        return true;
      });

      for (const n of nodes) {
        const l = life(n, t);
        if (!l) continue;
        const near = nearPointer(n.x, n.y);
        if (n.glow > 0.05) {
          ctx!.fillStyle = SPARK;
          ctx!.globalAlpha = n.glow * 0.35 * l;
          ctx!.beginPath();
          ctx!.arc(n.x, n.y, 3 + n.glow * (7 + energy * 7), 0, Math.PI * 2);
          ctx!.fill();
        }
        ctx!.fillStyle = NODE;
        ctx!.globalAlpha = l * Math.min(1, 0.65 + n.glow * 0.35 + near * 0.35);
        ctx!.beginPath();
        ctx!.arc(n.x, n.y, (1.4 + n.glow * 1.6 + near * 1.2) * l, 0, Math.PI * 2);
        ctx!.fill();
      }
      ctx!.globalAlpha = 1;

      if (!reduce) raf = requestAnimationFrame(draw);
    }

    const onPointer = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
    };
    const onLeave = () => {
      pointer.x = pointer.y = -1e4;
    };

    const observer = new ResizeObserver(() => {
      seed();
      if (reduce) draw(Infinity); // static, fully grown network
    });
    observer.observe(canvas);
    window.addEventListener("pointermove", onPointer);
    document.addEventListener("pointerleave", onLeave);
    if (!reduce) raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
