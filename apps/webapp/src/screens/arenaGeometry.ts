type Point = [number, number];
type Polygon = Point[];
export interface Cell { points: Polygon; center: Point; radius: number }
const width = 360, height = 300;
function area(poly: Polygon) {
  return Math.abs(poly.reduce((sum, [x, y], i) => {
    const [u, v] = poly[(i + 1) % poly.length];
    return sum + x*v - y*u;
  }, 0)) / 2;
}

// Cut convex polygons by area, preserving each player's share even for uneven bets.
export function layout(stakes: number[]): Cell[] {
  const cells: Cell[] = [];
  function split(poly: Polygon, ids: number[], depth: number) {
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
    if (ids.length === 1) {
      const mean = (a: number[]) => a.reduce((x,y) => x+y) / a.length;
      const center: Point = [mean(xs), mean(ys)];
      const radius = Math.min(...poly.map(([x,y], i) => {
        const [u,v] = poly[(i+1)%poly.length];
        return Math.abs((x-u)*(y-center[1]) - (y-v)*(x-center[0])) / (Math.hypot(x-u,y-v) || 1);
      }));
      cells[ids[0]] = { points: poly, center, radius };
      return;
    }
    const sum = ids.reduce((n,i) => n + stakes[i], 0);
    let cut = 1, part = stakes[ids[0]];
    while (cut < ids.length - 1 && part + stakes[ids[cut]]/2 < sum/2) part += stakes[ids[cut++]];
    const horizontal = Math.max(...xs)-Math.min(...xs) > Math.max(...ys)-Math.min(...ys);
    const slope = Math.sin(ids[0]*23 + depth*7 + 1)*0.32;
    const project = ([x,y]: Point) => horizontal ? x+y*slope : y+x*slope;
    function clip(limit: number, sign: number) {
      const out: Polygon = [];
      poly.forEach((p,i) => {
        const q = poly[(i+1)%poly.length];
        const a = sign*(project(p)-limit), b = sign*(project(q)-limit);
        if (a <= 0) out.push(p);
        if (a*b < 0) out.push([p[0]+(q[0]-p[0])*a/(a-b), p[1]+(q[1]-p[1])*a/(a-b)]);
      });
      return out;
    }
    const target = area(poly)*part/sum;
    let lo = Math.min(...poly.map(project)), hi = Math.max(...poly.map(project));
    for (let i=0; i<36; i++) {
      const mid = (lo+hi)/2;
      if (area(clip(mid, 1)) < target) lo = mid;
      else hi = mid;
    }
    split(clip(hi,1), ids.slice(0,cut), depth+1);
    split(clip(hi,-1), ids.slice(cut), depth+1);
  }
  if (stakes.length) split([[0,0],[width,0],[width,height],[0,height]], stakes.map((_,i)=>i).sort((a,b)=>stakes[b]-stakes[a]), 0);
  return cells;
}

// Trace a slowing billiard path backwards from the server-selected cell.
export function ball([x,y]: Point, round: number, progress: number): Point {
  const distance = 4200 * (1-Math.max(0, Math.min(1, progress))) ** 1.85;
  const angle = 0.53 + (round*0.618 % 1)*0.55;
  function reflect(value: number, size: number) {
    const inset = Math.min(8, x, y, width-x, height-y);
    const span = size-2*inset;
    return inset + span - Math.abs((value-inset)%(2*span)-span);
  }
  return [reflect(x+distance*Math.cos(angle),width), reflect(y+distance*Math.sin(angle),height)];
}

export function contains(poly: Polygon, [x,y]: Point) {
  return poly.every(([u,v],i) => {
    const [a,b] = poly[(i+1)%poly.length];
    return (a-u)*(y-v) >= (b-v)*(x-u);
  });
}
