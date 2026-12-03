"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./guide.module.css";

/**
 * `target` is a data-tour value in the chat: the robot walks to it, points at it and it gets highlighted.
 * `stage`: the robot walks to the middle of the conversation and bows.
 */
const STEPS: { text: string; target?: string; stage?: true }[] = [
  { text: "Cześć! Jestem agentem Damiana. W kilku krokach pokażę Ci, jak ze mnie korzystać." },
  {
    text: "Tutaj zadajesz pytania: o doświadczenie, projekty, technologie albo sposób pracy. Możesz pisać po polsku lub po angielsku.",
    target: "composer",
  },
  { text: "Nie wiesz, od czego zacząć? Kliknij jedną z gotowych podpowiedzi.", target: "suggestions" },
  { text: "Sieć synaps pokazuje, co robię: kiedy biegną po niej impulsy, przeszukuję profil.", target: "mind" },
  {
    text: "Odpowiadam wyłącznie na podstawie treści, które przekazał mi Damian. Jeśli czegoś w nich nie ma, mówię to wprost. Powodzenia!",
    stage: true,
  },
];

type Point = "wave" | "walk" | "side" | "down" | "up" | "bow";
type Pose = { face: "left" | "right"; point: Point };
type Spot = Pose & { x: number; y: number };

const WALK_MS = 1100; // keep in sync with .placed transition in guide.module.css
const LEAVE_MS = 1900; // .leave.placed transition (1.8s) plus a frame of margin
const EDGE = 8; // keep clear of the viewport edges, px
const GAP = 12;

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));
const overlaps = (a: DOMRect, x: number, y: number, w: number, h: number) =>
  x < a.right && x + w > a.left && y < a.bottom && y + h > a.top;

function targetRect(step: number): DOMRect | null {
  const name = STEPS[step].target;
  return (name && document.querySelector(`[data-tour="${name}"]`)?.getBoundingClientRect()) || null;
}

/**
 * Where the robot stands: centre stage for the farewell, next to the target (right, above, left or below —
 * first that fits), else in its corner.
 */
function findSpot(step: number, rw: number, rh: number): Spot {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxX = vw - rw - EDGE;
  const maxY = vh - rh - EDGE;
  const stage = STEPS[step].stage && document.querySelector('[data-tour="conversation"]')?.getBoundingClientRect();
  if (stage) {
    const x = clamp(stage.left + stage.width / 2 + (vw > 520 ? 40 : 60), EDGE, maxX); // leaves room for the bubble on the left
    return { x, y: clamp(stage.top + stage.height * 0.42 - rh / 2, EDGE, maxY), face: "left", point: "bow" };
  }
  const t = targetRect(step);
  if (!t) {
    const bottom = vw <= 520 ? 176 : 120; // above the message box
    return { x: maxX - 16, y: vh - bottom - rh, face: "left", point: "wave" };
  }
  const midY = clamp(t.top + t.height / 2 - rh / 2, EDGE, maxY);
  const nearRight = clamp(t.right - rw - 24, EDGE, maxX);
  if (t.right + GAP + rw <= vw - EDGE) return { x: t.right + GAP, y: midY, face: "left", point: "side" };
  if (t.top - rh - 4 >= EDGE) return { x: nearRight, y: t.top - rh - 4, face: "left", point: "down" };
  if (t.left - GAP - rw >= EDGE) return { x: t.left - GAP - rw, y: midY, face: "right", point: "side" };
  return { x: nearRight, y: clamp(t.bottom + 4, EDGE, maxY), face: "left", point: "up" };
}

/** Bubble beside the robot, away from the target; above or below it when the sides don't fit. */
function bubbleSpot(r: { x: number; y: number; w: number; h: number }, bw: number, bh: number, t: DOMRect | null) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const y = clamp(r.y + r.h - bh, EDGE, vh - bh - EDGE);
  const left = r.x - GAP - bw;
  const right = r.x + r.w + GAP;
  const targetIsLeft = t ? t.left + t.width / 2 < r.x + r.w / 2 : false;
  const sides = targetIsLeft ? [right, left] : [left, right];
  for (const x of sides) {
    if (x >= EDGE && x + bw <= vw - EDGE && !(t && overlaps(t, x, y, bw, bh))) return { x, y };
  }
  const x = clamp(r.x + r.w - bw, EDGE, vw - bw - EDGE);
  const above = r.y - bh - GAP;
  if (above >= EDGE && !(t && overlaps(t, x, above, bw, bh))) return { x, y: above };
  return { x, y: clamp(r.y + r.h + GAP, EDGE, vh - bh - EDGE) };
}

// Positions change through element.style (CSSOM), never style attributes, so the nonce CSP is unaffected.
const moveTo = (el: HTMLElement, x: number, y: number) => {
  el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
};

export function Guide({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState<"walk" | "talk" | "leave">("talk");
  const [pose, setPose] = useState<Pose>({ face: "left", point: "wave" });
  const [layout, setLayout] = useState(0); // bumped on resize
  const [placed, setPlaced] = useState(false);
  const robotRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLElement>(null);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  const last = step === STEPS.length - 1;

  // Walk to the spot for this step (first placement is instant; the pop-in animation covers it).
  useLayoutEffect(() => {
    const el = robotRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const spot = findSpot(step, width, height);
    const prev = posRef.current;
    posRef.current = { x: spot.x, y: spot.y };
    moveTo(el, spot.x, spot.y);
    if (!prev) requestAnimationFrame(() => setPlaced(true)); // transitions only after the first placement
    if (!prev || Math.hypot(prev.x - spot.x, prev.y - spot.y) < 4) {
      setPose(spot);
      setPhase("talk");
    } else {
      setPose({ face: spot.x < prev.x ? "left" : "right", point: "walk" });
      setPhase("walk");
      // A timer, not transitionend: that event is skipped when a transition is retargeted or the tab is hidden.
      const timer = setTimeout(() => {
        setPose(spot);
        setPhase("talk");
      }, WALK_MS);
      return () => clearTimeout(timer);
    }
  }, [step, layout]);

  // Once standing still: place the bubble and highlight the target.
  useLayoutEffect(() => {
    const bubble = bubbleRef.current;
    const pos = posRef.current;
    const robot = robotRef.current;
    if (phase !== "talk" || !bubble || !pos || !robot) return;
    const t = targetRect(step);
    const { width, height } = robot.getBoundingClientRect();
    const b = bubbleSpot({ ...pos, w: width, h: height }, bubble.offsetWidth, bubble.offsetHeight, t);
    moveTo(bubble, b.x, b.y);

    const name = STEPS[step].target;
    const el = name ? document.querySelector(`[data-tour="${name}"]`) : null;
    el?.classList.add("tour-target");
    return () => el?.classList.remove("tour-target");
  }, [phase, step]);

  // Turn right and walk off the screen.
  const leave = useCallback(() => {
    const el = robotRef.current;
    const pos = posRef.current;
    setPose({ face: "right", point: "walk" });
    setPhase("leave");
    if (el && pos) moveTo(el, window.innerWidth + 40, pos.y);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(onClose, reduce ? 0 : LEAVE_MS);
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && leave();
    const onResize = () => setLayout((n) => n + 1);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [leave]);

  return (
    <>
      <div
        ref={robotRef}
        className={`${styles.robot} ${styles[phase] ?? ""} ${placed ? styles.placed : ""}`}
        data-face={pose.face}
        data-point={pose.point}
        aria-hidden="true"
      >
        {/* pop-in lives on its own wrapper so it plays once, not again after every walk */}
        <div className={styles.enter}>
          <div className={styles.body}>
            <svg className={styles.figure} viewBox="0 0 120 144">
              {/* ids are global, fine while only one guide is ever mounted */}
              <defs>
                <linearGradient id="cg-shell" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#1f5a5c" />
                  <stop offset="1" stopColor="#0a2023" />
                </linearGradient>
                <radialGradient id="cg-visor" cx="0.3" cy="0.25" r="0.95">
                  <stop offset="0" stopColor="#1e6a64" />
                  <stop offset="0.5" stopColor="#0f2b2e" />
                  <stop offset="1" stopColor="#06171a" />
                </radialGradient>
                <linearGradient id="cg-wing" x1="0" y1="0" x2="1" y2="0.4">
                  <stop offset="0" stopColor="#8ee6cf" stopOpacity="0.6" />
                  <stop offset="0.6" stopColor="#8ee6cf" stopOpacity="0.28" />
                  <stop offset="1" stopColor="#ffb547" stopOpacity="0.08" />
                </linearGradient>
                <radialGradient id="cg-aura">
                  <stop offset="0" stopColor="#8ee6cf" stopOpacity="0.22" />
                  <stop offset="0.55" stopColor="#8ee6cf" stopOpacity="0.1" />
                  <stop offset="1" stopColor="#8ee6cf" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="cg-thrust">
                  <stop offset="0" stopColor="#ffe3a3" stopOpacity="0.95" />
                  <stop offset="1" stopColor="#ff8a3d" stopOpacity="0" />
                </radialGradient>
                <filter id="cg-glow" x="-60%" y="-60%" width="220%" height="220%">
                  <feGaussianBlur stdDeviation="1.8" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <clipPath id="cg-visor-clip">
                  <rect x="32" y="36" width="56" height="28" rx="14" />
                </clipPath>
              </defs>

              <circle className={styles.aura} cx="60" cy="82" r="64" fill="url(#cg-aura)" />

              {/* constellation wings behind the body; the left one is the right one mirrored */}
              {[false, true].map((mirrored) => (
                <g key={String(mirrored)} transform={mirrored ? "matrix(-1 0 0 1 120 0)" : undefined}>
                  <g className={styles.wing}>
                    <path className={styles.feather} d="M86 96 C100 76 122 66 136 72 C130 78 132 84 126 88 C132 92 128 99 120 100 C124 106 116 111 108 108 C102 112 92 108 86 104 Z" />
                    <path className={styles.constellation} d="M96 94 L110 82 L126 76 M110 82 L118 94 L106 102 L96 94" />
                    <g className={styles.stars}>
                      <circle cx="110" cy="82" r="1.8" />
                      <circle cx="126" cy="76" r="1.4" />
                      <circle cx="118" cy="94" r="1.6" />
                      <circle cx="106" cy="102" r="1.3" />
                    </g>
                  </g>
                </g>
              ))}

              <g className={styles.dust}>
                <circle cx="50" cy="140" r="1.6" />
                <circle cx="60" cy="143" r="1.2" />
                <circle cx="70" cy="139" r="1.5" />
              </g>
              <g className={styles.legL}>
                <ellipse className={styles.thrust} cx="47.5" cy="143" rx="8" ry="4.5" />
                <rect className={styles.shell} x="41" y="120" width="13" height="20" rx="6" />
              </g>
              <g className={styles.legR}>
                <ellipse className={styles.thrust} cx="72.5" cy="143" rx="8" ry="4.5" />
                <rect className={styles.shell} x="66" y="120" width="13" height="20" rx="6" />
              </g>

              <g key={`head-${pose.point}`} className={styles.head}>
                {/* orbit instead of a plain halo: a moon circles it (x and y swing a quarter period apart) */}
                <g className={styles.orbit}>
                  <ellipse className={styles.halo} cx="60" cy="9" rx="24" ry="6" />
                  <g className={styles.moonX}>
                    <g className={styles.moonY}>
                      <circle className={styles.moon} cx="60" cy="9" r="2.6" />
                    </g>
                  </g>
                </g>
                <rect className={styles.shell} x="22" y="22" width="76" height="56" rx="22" />
                <rect x="32" y="36" width="56" height="28" rx="14" fill="url(#cg-visor)" />
                <g clipPath="url(#cg-visor-clip)" className={styles.space}>
                  <ellipse className={styles.nebula} cx="62" cy="58" rx="16" ry="5" />
                  <circle cx="38" cy="41" r="1.2" />
                  <circle cx="44" cy="59" r="1" />
                  <circle cx="58" cy="40" r="1.3" />
                  <circle cx="61" cy="61" r="0.9" />
                  <circle cx="81" cy="42" r="1.2" />
                  <circle cx="84" cy="57" r="1" />
                  <line className={styles.shooting} x1="30" y1="38" x2="40" y2="42" />
                </g>
                <path className={styles.shine} d="M38 44 Q42 38 52 38" />
                <ellipse className={styles.eye} cx="48" cy="50" rx="5" ry="5.5" filter="url(#cg-glow)" />
                <ellipse className={styles.eye} cx="72" cy="50" rx="5" ry="5.5" filter="url(#cg-glow)" />
              </g>

              <rect className={styles.shell} x="52" y="77" width="16" height="8" rx="3" />
              <rect className={`${styles.shell} ${styles.armL}`} x="18" y="90" width="12" height="28" rx="6" />
              <rect className={styles.shell} x="34" y="84" width="52" height="44" rx="16" />
              <circle className={styles.ring} cx="60" cy="104" r="10" />
              <path
                className={styles.core}
                d="M60 95 L62 102 L69 104 L62 106 L60 113 L58 106 L51 104 L58 102 Z"
                filter="url(#cg-glow)"
              />
              {/* keyed so the gesture restarts on every step */}
              <g key={`${step}-${pose.point}`} className={styles.arm}>
                <rect className={styles.shell} x="90" y="60" width="12" height="34" rx="6" />
                <circle className={styles.tip} cx="96" cy="63" r="3" filter="url(#cg-glow)" />
              </g>
            </svg>
          </div>
        </div>
      </div>

      <section
        key={step}
        ref={bubbleRef}
        className={`${styles.bubble} ${phase === "talk" ? styles.shown : ""}`}
        aria-label="Przewodnik"
        aria-live="polite"
        aria-hidden={phase !== "talk"}
      >
        <p className={styles.counter}>
          Krok {step + 1} z {STEPS.length}
        </p>
        <p>{STEPS[step].text}</p>
        <div className={styles.actions}>
          {!last && (
            <button type="button" className="btn btn-ghost" onClick={leave} tabIndex={phase === "talk" ? 0 : -1}>
              Pomiń
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => (last ? leave() : setStep(step + 1))}
            tabIndex={phase === "talk" ? 0 : -1}
          >
            {last ? "Zaczynam" : "Dalej"}
          </button>
        </div>
      </section>
    </>
  );
}
