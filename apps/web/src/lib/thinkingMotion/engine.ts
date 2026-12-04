import {
  ACTIVE_THINKING_STATES,
  THINKING_CATALOG,
  THINKING_PLACEMENTS,
  THINKING_STATE_LABELS,
  getThinkingCatalogItem,
  type ThinkingPlacement,
  type ThinkingState,
  type ThinkingVariantId,
} from "./catalog";

export {
  THINKING_CATALOG,
  THINKING_PLACEMENTS,
  THINKING_STATE_LABELS,
  ACTIVE_THINKING_STATES,
};

export interface ThinkingOptions {
  variant?: ThinkingVariantId | string;
  placement?: ThinkingPlacement;
  size?: number;
  speed?: number;
  state?: ThinkingState;
  paused?: boolean;
  motion?: "system" | "off";
  theme?: "light" | "dark";
  decorative?: boolean;
  accentPrimary?: string;
  accentSecondary?: string;
}

export interface ThinkingController {
  update(next?: ThinkingOptions): void;
  destroy(): void;
}

type Pt = readonly [number, number] | readonly [number, number, number];
type MutablePt = [number, number] | [number, number, number];

interface ScenePainter {
  line(q: ReadonlyArray<Pt>, c: string, w: number, a: number, g?: number): void;
  dot(q: Pt, r: number, c: string, a: number, g?: number): void;
  fill(q: ReadonlyArray<Pt>, c: string, a: number): void;
}

const TAU = Math.PI * 2;
const C = 128;

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const frac = (x: number): number => ((x % 1) + 1) % 1;
const pt = (r: number, a: number, cx = C, cy = C): [number, number] => [
  cx + r * Math.cos(a),
  cy + r * Math.sin(a),
];
const ring = (n: number, r: number, phase = -Math.PI / 2, cx = C, cy = C): [number, number][] =>
  Array.from({ length: n }, (_, i) => pt(r, phase + (i * TAU) / n, cx, cy));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return null;
}

const rgba = (hex: string, a: number): string => {
  const safeHex = normalizeHexColor(hex) ?? "#44e4ff";
  return `rgba(${parseInt(safeHex.slice(1, 3), 16)},${parseInt(safeHex.slice(3, 5), 16)},${parseInt(safeHex.slice(5, 7), 16)},${clamp(a, 0, 1)})`;
};

const spark = (cx = C, cy = C, r = 19): [number, number][] => [
  [cx, cy - r],
  [cx + r * 0.25, cy - r * 0.25],
  [cx + r, cy],
  [cx + r * 0.25, cy + r * 0.25],
  [cx, cy + r],
  [cx - r * 0.25, cy + r * 0.25],
  [cx - r, cy],
  [cx - r * 0.25, cy - r * 0.25],
  [cx, cy - r],
];

const closed = (a: ReadonlyArray<Pt>): Pt[] => (a.length > 0 ? [...a, a[0]!] : []);

function along(points: ReadonlyArray<Pt>, u: number): Pt {
  if (points.length === 0) return [C, C];
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const d = Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
    lengths.push(d);
    total += d;
  }
  if (!total) return points[0]!;
  let d = clamp(u, 0, 1) * total;
  for (let i = 0; i < lengths.length; i += 1) {
    const segLen = lengths[i]!;
    if (d <= segLen || i === lengths.length - 1) {
      const f = segLen ? d / segLen : 0;
      return [lerp(points[i]![0], points[i + 1]![0], f), lerp(points[i]![1], points[i + 1]![1], f)];
    }
    d -= segLen;
  }
  return points[points.length - 1]!;
}

function arc(
  r: number,
  start = 0,
  span = TAU,
  cx = C,
  cy = C,
  sy = 1,
): [number, number][] {
  const n = Math.max(8, Math.ceil(Math.abs(span) * 12));
  return Array.from({ length: n + 1 }, (_, i) => {
    const ang = start + (span * i) / n;
    return [cx + r * Math.cos(ang), cy + sy * r * Math.sin(ang)];
  });
}

function project(
  [x, y, z]: readonly [number, number, number],
  a: number,
  b: number,
  scale = 1,
): [number, number, number] {
  const X = x * Math.cos(a) + z * Math.sin(a);
  const Z = -x * Math.sin(a) + z * Math.cos(a);
  const Y = y * Math.cos(b) - Z * Math.sin(b);
  const depth = y * Math.sin(b) + Z * Math.cos(b);
  const factor = 290 / (290 - depth);
  return [C + X * factor * scale, C + Y * factor * scale, depth];
}

function planeCircle(
  r: number,
  t: number,
  tilt: number,
  axis: number,
): [number, number, number][] {
  return Array.from({ length: 61 }, (_, i) => {
    const ang = (i * TAU) / 60;
    return project([r * Math.cos(ang), r * Math.sin(ang), 0], axis + t, tilt);
  });
}

export interface RenderSceneOptions {
  compact?: boolean;
  staticMode?: boolean;
  theme?: "light" | "dark";
  active?: boolean;
  accentPrimary?: string;
  accentSecondary?: string;
}

/** Deterministic 2D/3D vector & particle scene renderer (never mutates React state or invents progress). */
export function renderScene(
  painter: ScenePainter,
  id: ThinkingVariantId | string,
  time = 0,
  opts: RenderSceneOptions = {},
): void {
  const {
    compact = false,
    staticMode = false,
    theme = "dark",
    active = true,
    accentPrimary,
    accentSecondary,
  } = opts;
  const item = getThinkingCatalogItem(id as ThinkingVariantId);
  const a = normalizeHexColor(accentPrimary) ?? item.primary;
  const b = normalizeHexColor(accentSecondary) ?? item.secondary;
  const t = staticMode ? 0.37 : time;
  const light = theme === "light" ? "#0f6386" : "#d7fbff";

  const line = (q: ReadonlyArray<Pt>, color = a, w = 1.35, alpha = 0.25, glow = 0) =>
    painter.line(q, color, w, alpha, glow);
  const dot = (q: Pt, r = 2.4, c = a, alpha = 0.78, glow = 0) =>
    painter.dot(q, r, c, alpha, glow);
  const polygon = (q: ReadonlyArray<Pt>, c = a, alpha = 0.08) => painter.fill(q, c, alpha);
  const ringLine = (r: number, c = a, alpha = 0.16) => line(arc(r), c, 1, alpha);

  const energy = (q: ReadonlyArray<Pt>, i = 0, c = a, rate = 1.15, alpha = 1) => {
    line(q, c, 1.1, 0.25 * alpha);
    if (compact && i % 2) return;
    let u = frac(t * rate + i * 0.173);
    if (staticMode || !active) u = 0.52;
    const pulse = staticMode || !active ? 0.28 : 1;
    const trail = Array.from({ length: 7 }, (_, k) =>
      along(q, Math.max(0, u - (6 - k) * 0.026)),
    );
    line(trail, c, compact ? 1.8 : 2.5, 0.75 * alpha * pulse, compact ? 0 : 4);
    dot(along(q, u), compact ? 1.8 : 2.6, light, 0.88 * alpha * pulse, compact ? 0 : 7);
  };

  const orb = (
    r = 22,
    emblem: "spark" | "infinity" | "wave" | "brain" | "code" = "spark",
  ) => {
    polygon(closed(ring(8, r)), theme === "light" ? "#ebfaff" : "#07192b", 0.93);
    line(closed(ring(8, r)), a, 1.4, 0.75);
    line(arc(r + 5, t * 0.8, Math.PI * 0.9), b, 1.5, 0.85, 2);
    if (emblem === "spark") {
      polygon(spark(C, C, r * 0.57), light, 0.96);
      line(spark(C, C, r * 0.57), a, 0.8, 1, 4);
    } else if (emblem === "infinity") {
      const q = Array.from({ length: 65 }, (_, i) => {
        const z = (i * TAU) / 64;
        return [C + r * 0.66 * Math.sin(z), C + r * 0.35 * Math.sin(2 * z)] as const;
      });
      line(q, a, 2.4, 0.95, 4);
    } else if (emblem === "wave") {
      line(
        [
          [C - r * 0.66, C],
          [C - r * 0.3, C],
          [C - r * 0.1, C - r * 0.36],
          [C + r * 0.13, C + r * 0.35],
          [C + r * 0.35, C],
          [C + r * 0.67, C],
        ],
        a,
        2.2,
        0.95,
        3,
      );
    } else if (emblem === "brain") {
      for (const sign of [-1, 1]) {
        const pts: [number, number][] = [
          [C, C - r * 0.64],
          [C + sign * r * 0.24, C - r * 0.74],
          [C + sign * r * 0.63, C - r * 0.42],
          [C + sign * r * 0.69, C + r * 0.12],
          [C + sign * r * 0.48, C + r * 0.55],
          [C + sign * r * 0.24, C + r * 0.42],
          [C + sign * r * 0.24, C + r * 0.7],
        ];
        line(pts, a, 2, 0.95, 2);
        line(
          [
            [C + sign * r * 0.48, C - r * 0.44],
            [C + sign * r * 0.26, C - r * 0.21],
            [C + sign * r * 0.26, C + r * 0.06],
            [C + sign * r * 0.55, C + r * 0.13],
          ],
          b,
          1.5,
          0.95,
        );
        dot(pts[pts.length - 1]!, 2.5, b);
      }
      polygon(spark(C, C, r * 0.27), light, 0.95);
    } else {
      for (const s of [-1, 1]) {
        line(
          [
            [C + s * r * 0.6, C - r * 0.37],
            [C + s * r * 0.22, C],
            [C + s * r * 0.6, C + r * 0.37],
          ],
          a,
          2,
          0.9,
          2,
        );
      }
      line(
        [
          [C + r * 0.14, C - r * 0.46],
          [C - r * 0.14, C + r * 0.46],
        ],
        b,
        1.6,
        0.9,
      );
    }
  };

  const swept = (r: number, i = 0, c = a, dir = 1) => {
    ringLine(r, c, 0.21);
    const q = arc(r, t * TAU * 0.64 * dir + i, Math.PI * 0.48);
    line(q, c, 2.5, 0.86, 5);
    dot(q[q.length - 1]!, 2.6, light, 0.95, 5);
  };

  const nodes = (q: ReadonlyArray<Pt>, r = 3, c = a) =>
    q.forEach((x, i) => {
      dot(x, r + 2, c, 0.14);
      dot(x, r, i % 4 === 0 ? b : c, 0.88, 2);
    });

  const pcb = (count = 12, inner = 36, outer = 100, style = 0) => {
    for (let i = 0; i < count; i += 1) {
      const angle = (i * TAU) / count - Math.PI / 2;
      const side = Math.floor((i + count / 8) / (count / 4)) % 4;
      const start = pt(inner, angle);
      const end = pt(outer - (i % 3) * 6, angle + 0.08 * (i % 2 ? 1 : -1));
      let q: [number, number][];
      if (side % 2 === 0) {
        const y = lerp(start[1], end[1], 0.5);
        q = [start, [start[0], y], [end[0], y], end];
      } else {
        const x = lerp(start[0], end[0], 0.5);
        q = [start, [x, start[1]], [x, end[1]], end];
      }
      energy(q, i, i % 3 === 0 ? b : a, 1.3 + (i % 3) * 0.13);
      dot(end, 2.6, i % 3 === 0 ? b : a, 0.95, 3);
      if (!compact && style === 1) {
        const e = pt(outer - 13, angle + 0.17);
        const m = q[2]!;
        line([m, [m[0], e[1]], e], b, 0.8, 0.27);
        dot(e, 1.3, b, 0.5);
      }
    }
  };

  if (!compact) {
    for (let i = 0; i < 48; i += 1) {
      const q = pt(116, (i * TAU) / 48);
      const z = pt(112 - (i % 4 === 0 ? 3 : 0), (i * TAU) / 48);
      line([q, z], a, 1, i % 4 === 0 ? 0.24 : 0.11);
    }
    ringLine(109, a, 0.09);
  }

  switch (item.id) {
    case "neural-nexus": {
      const o = ring(10, 91);
      const m = ring(6, 52, 0);
      energy(closed(o), 0, b, 0.8);
      energy(closed(m), 2, a, 1.2);
      o.forEach((v, i) => energy([v, m[i % 6]!, m[(i + 1) % 6]!], i, a, 1.5));
      m.forEach((v, i) => energy([v, [C, C]], i + 1, i % 2 ? b : a, 1.35));
      nodes(o, 3.2);
      nodes(m, 2.8);
      orb(19);
      break;
    }
    case "quantum-core": {
      for (let i = 0; i < 3; i += 1) {
        const q = planeCircle(
          82 + i * 5,
          t * 0.66 * (i % 2 ? -1 : 1) + i * 1.1,
          0.9 + i * 0.6,
          i * 1.05,
        );
        line(q, i % 2 ? b : a, 1.25, 0.34);
        energy(q, i * 2, i % 2 ? b : a, 1.4);
        dot(along(q, frac(t * 0.92 + i * 0.3)), 3, light, 0.95, 6);
      }
      orb(25);
      break;
    }
    case "code-synthesis": {
      const frame: [number, number][] = [
        [37, 60],
        [204, 60],
        [219, 75],
        [219, 195],
        [37, 195],
        [37, 60],
      ];
      line(frame, a, 1.5, 0.6);
      polygon(frame, theme === "light" ? "#f1f8ff" : "#081d29", 0.8);
      line(
        [
          [37, 82],
          [219, 82],
        ],
        a,
        1,
        0.5,
      );
      for (let i = 0; i < 3; i += 1) dot([50 + 9 * i, 71], 2, i === 0 ? b : a, 0.8);
      for (let i = 0; i < 7; i += 1) {
        const y = 97 + i * 12;
        const x = 54 + (i % 3) * 12;
        const w = 54 + ((i * 29) % 75);
        line(
          [
            [x, y],
            [x + w, y],
          ],
          i % 2 ? b : a,
          3,
          0.22,
        );
        energy(
          [
            [x, y],
            [x + w, y],
          ],
          i,
          i % 3 ? a : b,
          1.8,
        );
      }
      line(
        [
          [190, 168],
          [199, 175],
          [190, 182],
        ],
        a,
        2,
        0.9,
        3,
      );
      line(
        [
          [202, 182],
          [210, 182],
        ],
        b,
        2,
        0.9,
        3,
      );
      break;
    }
    case "circuit-intelligence":
      pcb(16, 34, 101, 1);
      swept(39, 0, a);
      orb(27);
      break;
    case "holographic-cube": {
      const pts: [number, number, number][] = [
        [-1, -1, -1],
        [-1, -1, 1],
        [-1, 1, -1],
        [-1, 1, 1],
        [1, -1, -1],
        [1, -1, 1],
        [1, 1, -1],
        [1, 1, 1],
      ];
      const edges: [number, number][] = [];
      for (let i = 0; i < 8; i += 1) {
        for (let j = i + 1; j < 8; j += 1) {
          if (pts[i]!.filter((v, k) => v !== pts[j]![k]).length === 1) edges.push([i, j]);
        }
      }
      for (let k = 0; k < 2; k += 1) {
        const scale = k ? 29 : 60;
        const q = pts.map((v) =>
          project(
            [v[0] * scale, v[1] * scale, v[2] * scale],
            t * 0.9 + (k ? 1.2 : 0),
            0.45 + t * 0.52 * (k ? -1 : 1),
          ),
        );
        edges.forEach(([i, j], z) => energy([q[i]!, q[j]!], z + k * 6, k ? b : a, 1.2));
        q.forEach((v) => dot(v, k ? 2 : 3, a, 0.7, 2));
      }
      orb(16);
      break;
    }
    case "data-vortex": {
      for (let j = 0; j < 4; j += 1) {
        const q = Array.from({ length: 64 }, (_, i) => {
          const f = i / 63;
          const r = 19 + f * 85;
          const ang = f * TAU * 1.2 + (j * TAU) / 4 + t * 0.75;
          return project([r * Math.cos(ang), r * Math.sin(ang), Math.sin(f * 6) * 19], 0.15, 0.42);
        });
        line(q, j % 2 ? b : a, 1.2, 0.38);
        for (let k = 0; k < 4; k += 1) energy(q, j * 4 + k, j % 2 ? b : a, -1.3, 0.8);
      }
      orb(17);
      break;
    }
    case "agent-swarm": {
      const q = ring(7, 87, t * 0.48).map((v, i) =>
        project([v[0] - C, v[1] - C, Math.sin(i * 1.2 + t) * 23], 0.32, 0.48),
      );
      energy(closed(q), 0, b, 0.8);
      q.forEach((v, i) => {
        energy([[C, C], v], i, a, 1.1);
        energy([v, q[(i + 2) % q.length]!], i + 3, b, 0.8, 0.7);
        polygon(closed(ring(6, 9, 0, v[0], v[1])), a, 0.14);
        line(closed(ring(6, 9, 0, v[0], v[1])), a, 1.4, 0.8);
        dot(v, 2.6, light, 0.9, 3);
      });
      orb(24);
      break;
    }
    case "cognitive-wave": {
      for (let j = 0; j < 5; j += 1) {
        const q = Array.from({ length: 101 }, (_, i) => {
          const x = 26 + i * 2.04;
          const amp = 13 + 8 * j;
          return [
            x,
            C + Math.sin(i * 0.14 + t * 9 + j * 0.7) * amp * Math.sin((i * Math.PI) / 100),
          ] as const;
        });
        line(q, j % 2 ? b : a, j === 2 ? 2.2 : 1.1, 0.58, 3);
        energy(q, j, j % 2 ? b : a, 1.3, 0.7);
      }
      orb(16, "wave");
      break;
    }
    case "logic-tree": {
      const q: [number, number][] = [
        [36, 128],
        [86, 128],
        [86, 66],
        [86, 190],
        [150, 66],
        [150, 190],
        [150, 128],
        [216, 42],
        [216, 91],
        [216, 165],
        [216, 215],
        [216, 128],
      ];
      [
        [0, 1, 2, 4, 7],
        [0, 1, 2, 4, 8],
        [0, 1, 3, 5, 9],
        [0, 1, 3, 5, 10],
        [0, 1, 6, 11],
      ].forEach((r, i) => {
        const v: [number, number][] = [q[r[0]!]!];
        for (let k = 1; k < r.length; k += 1) {
          const end = q[r[k]!]!;
          const prev = v[v.length - 1]!;
          v.push([end[0], prev[1]], end);
        }
        energy(v, i, i % 2 ? b : a, 1.35);
      });
      nodes(
        q.filter((_, i) => i !== 0),
        3,
      );
      dot(q[0]!, 6, light, 0.9, 5);
      break;
    }
    case "token-matrix": {
      for (let y = 0; y < 9; y += 1) {
        for (let x = 0; x < 9; x += 1) {
          const X = 52 + x * 19;
          const Y = 52 + y * 19;
          const u = frac((x + y) * 0.085 - t * 1.25);
          const alpha = 0.16 + 0.65 * Math.pow(0.5 + 0.5 * Math.cos(u * TAU), 5);
          polygon(
            [
              [X - 5, Y - 5],
              [X + 5, Y - 5],
              [X + 5, Y + 5],
              [X - 5, Y + 5],
              [X - 5, Y - 5],
            ],
            (x + y) % 4 === 0 ? b : a,
            alpha,
          );
          if (x === y && y % 2 === 0) dot([X, Y], 1.5, light, 0.75, 2);
        }
      }
      break;
    }
    case "neural-mesh": {
      const ps: [number, number, number][] = [];
      for (let j = 1; j <= 5; j += 1) {
        const theta = (j * Math.PI) / 6;
        for (let i = 0; i < 10; i += 1) {
          const phi = (i * TAU) / 10 + (j % 2) * 0.23;
          ps.push([
            86 * Math.sin(theta) * Math.cos(phi),
            86 * Math.cos(theta),
            86 * Math.sin(theta) * Math.sin(phi),
          ]);
        }
      }
      const q = ps.map((v) => project(v, t * 0.75, 0.35));
      for (let j = 0; j < 5; j += 1) {
        for (let i = 0; i < 10; i += 1) {
          const k = j * 10 + i;
          const links = [j * 10 + ((i + 1) % 10), ...(j < 4 ? [(j + 1) * 10 + i] : [])];
          for (const l of links) {
            const front = (q[k]![2] + q[l]![2]) / 2;
            line([q[k]!, q[l]!], front > 0 ? a : b, 1, front > 0 ? 0.35 : 0.12);
            if ((k + l) % 4 === 0 && front > -20) {
              energy([q[k]!, q[l]!], k, front > 0 ? a : b, 1.7, 0.72);
            }
          }
        }
      }
      q.forEach((v) => dot(v, v[2] > 0 ? 2.6 : 1.5, v[2] > 0 ? a : b, v[2] > 0 ? 0.8 : 0.36, 2));
      orb(15);
      break;
    }
    case "hex-agent-lattice": {
      const q = ring(6, 80);
      energy(closed(q), 0, b, 1);
      q.forEach((v, i) => {
        energy([[C, C], v], i, a, 1.6);
        const h = closed(ring(6, 19, -Math.PI / 2, v[0], v[1]));
        polygon(h, a, 0.08);
        line(h, a, 1.5, 0.78);
        const mini = spark(v[0], v[1], 7);
        if (i % 2) line(mini, b, 1.5, 0.9);
        else polygon(mini, a, 0.75);
      });
      orb(25);
      break;
    }
    case "neural-ring-reactor": {
      for (let i = 0; i < 3; i += 1) {
        const r = 42 + i * 24;
        swept(r, i * 1.3, i % 2 ? b : a, i % 2 ? -1 : 1);
        nodes(ring(8 + i * 2, r), 2);
      }
      ring(8, 90).forEach((v, i) => energy([pt(42, (i * TAU) / 8 - Math.PI / 2), v], i, b, 1.4));
      orb(24);
      break;
    }
    case "synaptic-starburst": {
      for (let i = 0; i < 13; i += 1) {
        const angle = (i * TAU) / 13;
        const q = [
          pt(27, angle),
          pt(48, angle + 0.12),
          pt(68, angle - 0.1),
          pt(100 - (i % 3) * 6, angle),
        ];
        energy(q, i, i % 3 === 0 ? b : a, 1.6);
        dot(q[q.length - 1]!, 3.5, a, 0.8, 3);
        if (!compact) {
          const v = pt(83, angle + 0.16);
          energy([q[1]!, v], i + 5, b, 1.2, 0.6);
          dot(v, 1.8, b, 0.7);
        }
      }
      orb(23);
      break;
    }
    case "asymmetric-neural-orbit": {
      const raw: [number, number, number][] = [
        [-64, -55, -12],
        [9, -84, 28],
        [65, -43, 7],
        [82, 22, -31],
        [40, 73, 20],
        [-24, 88, -15],
        [-88, 30, 37],
        [-79, -17, -25],
      ];
      const q = raw.map((v) => project(v, t * 0.61, 0.32));
      energy(closed(q), 0, b, 1.15);
      q.forEach((v, i) => {
        energy([v, [C, C], q[(i + 2) % 8]!], i, a, 1.45);
        dot(v, i % 3 === 0 ? 4.5 : 2.7, a, 0.9, 4);
      });
      swept(104, 1.5, b, -1);
      orb(19);
      break;
    }
    case "circuit-spark-chip": {
      pcb(20, 36, 99, 1);
      swept(46, 0, a);
      const q: [number, number][] = [
        [100, 100],
        [156, 100],
        [156, 156],
        [100, 156],
        [100, 100],
      ];
      polygon(q, "#071f30", 0.9);
      line(q, a, 2, 0.85, 4);
      for (let j = 0; j < 3; j += 1) {
        for (const sign of [-1, 1]) {
          line(
            [
              [C + sign * 28, C - 14 + j * 14],
              [C + sign * 38, C - 14 + j * 14],
            ],
            a,
            2,
            0.9,
          );
          line(
            [
              [C - 14 + j * 14, C + sign * 28],
              [C - 14 + j * 14, C + sign * 28 + sign * 10],
            ],
            a,
            2,
            0.9,
          );
        }
      }
      polygon(spark(C, C, 18), light, 0.9);
      break;
    }
    case "hex-brainwave": {
      const h = closed(ring(6, 43));
      polygon(h, "#102644", 0.9);
      line(h, a, 2, 0.9, 4);
      ring(6, 91).forEach((v, i) => {
        energy([pt(43, (i * TAU) / 6 - Math.PI / 2), v], i, a, 1.5);
        dot(v, 5, b, 0.9, 4);
      });
      swept(65, 1, b);
      orb(27, "wave");
      break;
    }
    case "infinity-circuit": {
      pcb(14, 54, 101, 0);
      swept(48, 1, b, -1);
      orb(34, "infinity");
      const q = Array.from({ length: 81 }, (_, i) => {
        const v = (i * TAU) / 80;
        return [C + 40 * Math.sin(v), C + 22 * Math.sin(2 * v)] as const;
      });
      energy(q, 0, a, 1.6);
      break;
    }
    case "neural-circuit-crest": {
      for (let i = 0; i < 4; i += 1) {
        const ang = Math.PI / 4 + (i * TAU) / 4;
        const q = [pt(24, ang), pt(42, ang), pt(52, ang - 0.28), pt(72, ang - 0.28), pt(82, ang)];
        energy(q, i, a, 1.6);
        dot(q[q.length - 1]!, 4, b, 0.8, 4);
        energy([q[2]!, pt(68, ang + 0.24)], i + 1, b, 1.4);
      }
      swept(93, 0, a);
      swept(78, 2, b, -1);
      orb(25, "brain");
      break;
    }
    case "circuit-brain-seal": {
      const sq: [number, number][] = [
        [44, 44],
        [212, 44],
        [212, 212],
        [44, 212],
      ];
      energy(closed(sq), 0, b, 0.8);
      sq.forEach((v, i) => {
        const q: MutablePt[] = [v, [v[0], C], [C, C]];
        energy(q, i, a, 1.25);
        const h = closed([
          [v[0] - 9, v[1] - 9],
          [v[0] + 9, v[1] - 9],
          [v[0] + 9, v[1] + 9],
          [v[0] - 9, v[1] + 9],
        ]);
        polygon(h, a, 0.16);
        line(h, a, 1.6, 0.9, 3);
        dot(v, 3.4, light, 0.9, 4);
      });
      swept(61, 1, a);
      swept(51, 2, b, -1);
      orb(34, "brain");
      break;
    }
  }
}

class CanvasPainter implements ScenePainter {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly scale: number;

  constructor(ctx: CanvasRenderingContext2D, scale: number) {
    this.ctx = ctx;
    this.scale = scale;
  }

  line(q: ReadonlyArray<Pt>, c: string, w: number, a: number, g = 0): void {
    if (q.length === 0) return;
    const x = this.ctx;
    x.beginPath();
    x.moveTo(q[0]![0], q[0]![1]);
    for (let i = 1; i < q.length; i += 1) x.lineTo(q[i]![0], q[i]![1]);
    x.strokeStyle = rgba(c, a);
    x.lineWidth = w;
    x.lineCap = "round";
    x.lineJoin = "round";
    if (g && this.scale >= 0.35) {
      x.strokeStyle = rgba(c, a * 0.16);
      x.lineWidth = w + g * 1.3;
      x.stroke();
      x.lineWidth = w + g * 0.55;
      x.strokeStyle = rgba(c, a * 0.28);
      x.stroke();
      x.strokeStyle = rgba(c, a);
      x.lineWidth = w;
    }
    x.stroke();
  }

  dot(q: Pt, r: number, c: string, a: number, g = 0): void {
    const x = this.ctx;
    if (g && this.scale >= 0.35) {
      x.beginPath();
      x.arc(q[0], q[1], r + g * 0.55, 0, TAU);
      x.fillStyle = rgba(c, a * 0.16);
      x.fill();
    }
    x.beginPath();
    x.arc(q[0], q[1], r, 0, TAU);
    x.fillStyle = rgba(c, a);
    x.fill();
  }

  fill(q: ReadonlyArray<Pt>, c: string, a: number): void {
    if (q.length === 0) return;
    const x = this.ctx;
    x.beginPath();
    x.moveTo(q[0]![0], q[0]![1]);
    for (let i = 1; i < q.length; i += 1) x.lineTo(q[i]![0], q[i]![1]);
    x.closePath();
    x.fillStyle = rgba(c, a);
    x.fill();
  }
}

export function snapshotSVG(
  id: ThinkingVariantId | string,
  t = 0.37,
  theme: "dark" | "light" = "dark",
  accents?: { accentPrimary?: string; accentSecondary?: string },
): string {
  const out: string[] = [];
  const point = (q: Pt) => `${q[0].toFixed(2)},${q[1].toFixed(2)}`;
  const svgPainter: ScenePainter = {
    line(q, c, w, a, g = 0) {
      if (q.length === 0) return;
      const points = q.map(point).join(" ");
      const color = normalizeHexColor(c) ?? "#44e4ff";
      if (g) {
        out.push(
          `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="${(w + g * 1.3).toFixed(2)}" stroke-opacity="${(a * 0.15).toFixed(3)}" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
      }
      out.push(
        `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="${w}" stroke-opacity="${a.toFixed(3)}" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    },
    dot(q, r, c, a, g = 0) {
      const color = normalizeHexColor(c) ?? "#44e4ff";
      if (g) {
        out.push(
          `<circle cx="${q[0].toFixed(2)}" cy="${q[1].toFixed(2)}" r="${(r + g * 0.55).toFixed(2)}" fill="${color}" opacity="${(a * 0.16).toFixed(3)}"/>`,
        );
      }
      out.push(
        `<circle cx="${q[0].toFixed(2)}" cy="${q[1].toFixed(2)}" r="${r.toFixed(2)}" fill="${color}" opacity="${a.toFixed(3)}"/>`,
      );
    },
    fill(q, c, a) {
      if (q.length === 0) return;
      const color = normalizeHexColor(c) ?? "#44e4ff";
      out.push(
        `<polygon points="${q.map(point).join(" ")}" fill="${color}" opacity="${a.toFixed(3)}"/>`,
      );
    },
  };

  renderScene(svgPainter, id, t, {
    theme,
    active: true,
    accentPrimary: accents?.accentPrimary,
    accentSecondary: accents?.accentSecondary,
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">${out.join("")}</svg>`;
}

export function snapshotSvgDataUri(
  id: ThinkingVariantId | string,
  t = 0.37,
  theme: "dark" | "light" = "dark",
  accents?: { accentPrimary?: string; accentSecondary?: string },
): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(snapshotSVG(id, t, theme, accents))}`;
}

interface NormalizedOptions {
  variant: ThinkingVariantId;
  placement: ThinkingPlacement;
  size: number;
  speed: number;
  state: ThinkingState;
  paused: boolean;
  motion: "system" | "off";
  theme: "light" | "dark";
  decorative: boolean;
  accentPrimary?: string;
  accentSecondary?: string;
}

interface SchedulerEntry {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  opts: NormalizedOptions;
  time: number;
  visible: boolean;
}

interface SchedulerEnv {
  media: MediaQueryList | null;
  change: () => void;
  io: IntersectionObserver | null;
}

const entries = new Set<SchedulerEntry>();
let raf = 0;
let last = 0;
let env: SchedulerEnv | null = null;

function eligible(e: SchedulerEntry): boolean {
  const reduced = Boolean(env?.media?.matches);
  const hidden = typeof document !== "undefined" ? document.hidden : false;
  return (
    e.visible &&
    ACTIVE_THINKING_STATES.has(e.opts.state) &&
    !e.opts.paused &&
    !reduced &&
    !hidden &&
    e.opts.motion !== "off"
  );
}

function paint(e: SchedulerEntry): void {
  if (!e.canvas.isConnected) return;
  const s = e.canvas.width / 256;
  e.ctx.setTransform(s, 0, 0, s, 0, 0);
  e.ctx.clearRect(0, 0, 256, 256);
  const isActive = eligible(e);
  renderScene(new CanvasPainter(e.ctx, s), e.opts.variant, e.time, {
    compact: e.opts.size < 56,
    staticMode: !isActive,
    active: isActive,
    theme: e.opts.theme,
    accentPrimary: e.opts.accentPrimary,
    accentSecondary: e.opts.accentSecondary,
  });
}

function wake(): void {
  if (!raf && env && [...entries].some(eligible)) {
    last = 0;
    raf = requestAnimationFrame(tick);
  }
}

function tick(now: number): void {
  raf = 0;
  const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
  if (!last || now - last >= 1000 / 45) {
    for (const e of entries) {
      if (eligible(e)) {
        e.time += dt * e.opts.speed;
        paint(e);
      }
    }
    last = now;
  }
  if (env && [...entries].some(eligible)) {
    raf = requestAnimationFrame(tick);
  } else {
    last = 0;
  }
}

function setup(): void {
  if (env || typeof window === "undefined") return;
  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  const change = () => {
    for (const e of entries) paint(e);
    if (raf && ![...entries].some(eligible)) {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    }
    wake();
  };

  const io =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver((list) => {
          for (const x of list) {
            const e = [...entries].find((v) => v.canvas === x.target);
            if (e) {
              e.visible = x.isIntersecting;
              paint(e);
            }
          }
          change();
        })
      : null;

  env = { media, change, io };
  media?.addEventListener("change", change);
  document.addEventListener("visibilitychange", change);
}

function normalizeOptions(v: ThinkingOptions = {}): NormalizedOptions {
  const placement: ThinkingPlacement =
    v.placement && Object.hasOwn(THINKING_PLACEMENTS, v.placement) ? v.placement : "chat";
  const n = Number(v.size ?? THINKING_PLACEMENTS[placement]);
  const s = Number(v.speed ?? 1.8);
  const variant = THINKING_CATALOG.some((x) => x.id === v.variant)
    ? (v.variant as ThinkingVariantId)
    : THINKING_CATALOG[0]!.id;
  const state: ThinkingState =
    v.state && Object.hasOwn(THINKING_STATE_LABELS, v.state) ? v.state : "idle";

  return {
    variant,
    placement,
    size: Number.isFinite(n) ? clamp(n, 16, 400) : THINKING_PLACEMENTS[placement],
    speed: Number.isFinite(s) ? clamp(s, 0.5, 2.5) : 1.8,
    state,
    paused: Boolean(v.paused),
    motion: v.motion === "off" ? "off" : "system",
    theme: v.theme === "light" ? "light" : "dark",
    decorative: Boolean(v.decorative),
    accentPrimary: normalizeHexColor(v.accentPrimary) ?? undefined,
    accentSecondary: normalizeHexColor(v.accentSecondary) ?? undefined,
  };
}

export function mountThinking(
  canvas: HTMLCanvasElement,
  initial: ThinkingOptions = {},
): ThinkingController | null {
  if (typeof window === "undefined") return null;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    ctx = null;
  }
  if (!ctx) return null;

  setup();
  const entry: SchedulerEntry = {
    canvas,
    ctx,
    opts: normalizeOptions(initial),
    time: 0.37,
    visible: env?.io === null,
  };
  entries.add(entry);
  env?.io?.observe(canvas);

  let disposed = false;
  function update(next: ThinkingOptions = {}): void {
    if (disposed) return;
    entry.opts = normalizeOptions({
      ...entry.opts,
      ...next,
      ...(next.placement && next.placement !== entry.opts.placement && !Object.hasOwn(next, "size")
        ? { size: THINKING_PLACEMENTS[next.placement] }
        : {}),
    });
    const size = entry.opts.size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixels = Math.ceil(size * dpr);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    if (canvas.width !== pixels || canvas.height !== pixels) {
      canvas.width = pixels;
      canvas.height = pixels;
    }
    if (entry.opts.decorative) {
      canvas.setAttribute("aria-hidden", "true");
      canvas.removeAttribute("role");
      canvas.removeAttribute("aria-label");
    } else {
      canvas.removeAttribute("aria-hidden");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", THINKING_STATE_LABELS[entry.opts.state]);
    }
    paint(entry);
    env?.change();
  }

  update();

  return {
    update,
    destroy(): void {
      if (disposed) return;
      disposed = true;
      env?.io?.unobserve(canvas);
      entries.delete(entry);
      if (entries.size === 0) {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        last = 0;
        env?.io?.disconnect();
        env?.media?.removeEventListener("change", env.change);
        if (typeof document !== "undefined" && env) {
          document.removeEventListener("visibilitychange", env.change);
        }
        env = null;
      } else {
        env?.change();
      }
    },
  };
}

export function motionDiagnostics(): {
  mounted: number;
  eligible: number;
  scheduled: boolean;
} {
  return {
    mounted: entries.size,
    eligible: env ? [...entries].filter(eligible).length : 0,
    scheduled: Boolean(raf),
  };
}
