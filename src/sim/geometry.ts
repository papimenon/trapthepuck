export interface Vec { x: number; y: number }

export const SIDE = 600;
export const TRI_H = (SIDE * Math.sqrt(3)) / 2;
/** Corners, origin = centroid, y down. Seat 0 top, 1 bottom right, 2 bottom left. */
export const CORNERS: readonly Vec[] = [
  { x: 0, y: (-2 * TRI_H) / 3 },
  { x: SIDE / 2, y: TRI_H / 3 },
  { x: -SIDE / 2, y: TRI_H / 3 },
];

export const dist = (a: Vec, b: Vec): number => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);

interface Edge { a: Vec; nx: number; ny: number }
/** Edges with unit inward normals. */
export const EDGES: readonly Edge[] = [0, 1, 2].map((i) => {
  const a = CORNERS[i];
  const b = CORNERS[(i + 1) % 3];
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const len = Math.sqrt(ex * ex + ey * ey);
  let nx = -ey / len;
  let ny = ex / len;
  // inward = towards origin
  if (nx * (0 - a.x) + ny * (0 - a.y) < 0) { nx = -nx; ny = -ny; }
  return { a, nx, ny };
});

/** Signed distance from the nearest edge (positive = inside). */
export function edgeClearance(p: Vec): number {
  let m = Infinity;
  for (const e of EDGES) m = Math.min(m, e.nx * (p.x - e.a.x) + e.ny * (p.y - e.a.y));
  return m;
}

/** Push p inside so that it's `margin` from every edge. Returns true if moved. */
export function clampToWalls(p: Vec, margin: number): boolean {
  let moved = false;
  for (const e of EDGES) {
    const d = e.nx * (p.x - e.a.x) + e.ny * (p.y - e.a.y);
    if (d < margin) { p.x += e.nx * (margin - d); p.y += e.ny * (margin - d); moved = true; }
  }
  return moved;
}
