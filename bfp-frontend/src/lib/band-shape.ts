// src/lib/band-shape.ts
//
// The depth band as a shape: everything between its shallow and deep edge lines. Painting chart
// cells instead left a narrow band on a steep bank smeared or empty, since the whole band can be
// thinner than one cell (Kevin, Jan 1 2027).

type XY = number[];
type Ring = XY[];
type Poly = Ring[];   // outer ring, then its holes

function area(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return Math.abs(a / 2);
}
function inside(p: XY, r: Ring): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** `outer` minus `inner`, for contour shapes where every part of `inner` lies inside `outer` (the
 *  water at least maxFt deep, inside the water at least minFt deep). */
export function between(outer: Poly[], inner: Poly[]): Poly[] {
  const shells = [...outer.map((p) => p[0]), ...inner.flatMap((p) => p.slice(1))];
  const holes = [...outer.flatMap((p) => p.slice(1)), ...inner.map((p) => p[0])];
  const made = shells.map((ring) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { poly: [ring] as Poly, a: area(ring), x0, y0, x1, y1 };
  }).sort((a, b) => a.a - b.a);
  for (const h of holes) {
    const [x, y] = h[0], a = area(h);
    // The smallest shape around it
    const s = made.find((m) => m.a > a && x >= m.x0 && x <= m.x1 && y >= m.y0 && y <= m.y1 && inside(h[0], m.poly[0]));
    s?.poly.push(h);
  }
  return made.map((m) => m.poly);
}
