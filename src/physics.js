const TAU = Math.PI * 2;
const EPS = 1e-10;

export function magnitude(v) {
  return Math.hypot(v.x, v.y);
}

export function normalizeRect(rect) {
  const x1 = Number(rect.x);
  const y1 = Number(rect.y);
  const x2 = x1 + Number(rect.w);
  const y2 = y1 + Number(rect.h);
  return {
    ...rect,
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1)
  };
}

export function regionVertices(region) {
  if (region.type === 'rect') {
    const r = normalizeRect(region);
    return [
      { x: r.x, y: r.y },
      { x: r.x + r.w, y: r.y },
      { x: r.x + r.w, y: r.y + r.h },
      { x: r.x, y: r.y + r.h }
    ];
  }
  if (region.type === 'polygon') return region.points || [];
  return [];
}

export function pointInRegion(point, region) {
  if (region.type === 'rect') {
    const r = normalizeRect(region);
    return point.x >= r.x - EPS && point.x <= r.x + r.w + EPS &&
      point.y >= r.y - EPS && point.y <= r.y + r.h + EPS;
  }
  if (region.type === 'circle') {
    return Math.hypot(point.x - region.cx, point.y - region.cy) <= region.r + EPS;
  }
  if (region.type === 'polygon') {
    const pts = region.points || [];
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      const crosses = ((a.y > point.y) !== (b.y > point.y)) &&
        (point.x < (b.x - a.x) * (point.y - a.y) / ((b.y - a.y) || EPS) + a.x);
      if (crosses) inside = !inside;
    }
    return inside;
  }
  return false;
}

export function magneticFieldAt(point, regions) {
  // Magnetic fields superpose algebraically; Bz > 0 points out of the screen.
  let bz = 0;
  for (const region of regions) {
    if (pointInRegion(point, region)) bz += Number(region.bz) || 0;
  }
  return bz;
}

export function cyclotronRadius(mass, charge, speed, bz) {
  if (!(mass > 0) || charge === 0 || bz === 0) return Infinity;
  return mass * speed / (Math.abs(charge) * Math.abs(bz));
}

export function cyclotronPeriod(mass, charge, bz) {
  if (!(mass > 0) || charge === 0 || bz === 0) return Infinity;
  return TAU * mass / (Math.abs(charge) * Math.abs(bz));
}

export function lorentzForce(particle, bz) {
  const qB = particle.q * bz;
  return { x: qB * particle.vy, y: -qB * particle.vx };
}

export function moveInUniformField(position, velocity, mass, charge, bz, dt) {
  if (!(mass > 0) || charge === 0 || bz === 0 || dt === 0) {
    return {
      position: { x: position.x + velocity.x * dt, y: position.y + velocity.y * dt },
      velocity: { ...velocity }
    };
  }
  const omega = charge * bz / mass;
  const a = omega * dt;
  const c = Math.cos(a), s = Math.sin(a);
  const vx = velocity.x, vy = velocity.y;
  return {
    position: {
      x: position.x + (vx * s + vy * (1 - c)) / omega,
      y: position.y + (vx * (c - 1) + vy * s) / omega
    },
    velocity: {
      x: vx * c + vy * s,
      y: -vx * s + vy * c
    }
  };
}

function cross(a, b) { return a.x * b.y - a.y * b.x; }
function subtract(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
function dot(a, b) { return a.x * b.x + a.y * b.y; }
function mod(a, n) { return ((a % n) + n) % n; }

function lineSegmentRayIntersections(p, direction, a, b) {
  const edge = subtract(b, a);
  const ap = subtract(a, p);
  const den = cross(direction, edge);
  if (Math.abs(den) < EPS) return [];
  const t = cross(ap, edge) / den;
  const u = cross(ap, direction) / den;
  return t > 1e-8 && u >= -1e-8 && u <= 1 + 1e-8 ? [{ x: p.x + direction.x * t, y: p.y + direction.y * t }] : [];
}

function lineCircleIntersections(p, direction, center, radius) {
  const f = subtract(p, center);
  const b = 2 * dot(f, direction);
  const c = dot(f, f) - radius * radius;
  const disc = b * b - 4 * c;
  if (disc < -EPS) return [];
  const root = Math.sqrt(Math.max(0, disc));
  const ts = [(-b - root) / 2, (-b + root) / 2].filter(t => t > 1e-8);
  return ts.map(t => ({ x: p.x + direction.x * t, y: p.y + direction.y * t }));
}

function circleSegmentIntersections(center, radius, a, b) {
  const d = subtract(b, a);
  const f = subtract(a, center);
  const aa = dot(d, d);
  const bb = 2 * dot(f, d);
  const cc = dot(f, f) - radius * radius;
  const disc = bb * bb - 4 * aa * cc;
  if (disc < -EPS || aa < EPS) return [];
  const root = Math.sqrt(Math.max(0, disc));
  const us = [(-bb - root) / (2 * aa), (-bb + root) / (2 * aa)];
  return us.filter(u => u >= -1e-8 && u <= 1 + 1e-8).map(u => ({ x: a.x + d.x * u, y: a.y + d.y * u }));
}

function circleCircleIntersections(c1, r1, c2, r2) {
  const dVec = subtract(c2, c1);
  const d = magnitude(dVec);
  if (d < EPS || d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
  const x = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h2 = r1 * r1 - x * x;
  if (h2 < -EPS) return [];
  const h = Math.sqrt(Math.max(0, h2));
  const ux = dVec.x / d, uy = dVec.y / d;
  const base = { x: c1.x + x * ux, y: c1.y + x * uy };
  const offset = { x: -uy * h, y: ux * h };
  const p1 = { x: base.x + offset.x, y: base.y + offset.y };
  const p2 = { x: base.x - offset.x, y: base.y - offset.y };
  return h < EPS ? [p1] : [p1, p2];
}

function regionBoundaryCandidatesStraight(position, direction, regions) {
  const out = [];
  for (const region of regions) {
    if (region.type === 'circle') {
      out.push(...lineCircleIntersections(position, direction, { x: region.cx, y: region.cy }, region.r));
    } else {
      const pts = regionVertices(region);
      for (let i = 0; i < pts.length; i++) out.push(...lineSegmentRayIntersections(position, direction, pts[i], pts[(i + 1) % pts.length]));
    }
  }
  return out;
}

function regionBoundaryCandidatesArc(center, radius, regions) {
  const out = [];
  for (const region of regions) {
    if (region.type === 'circle') {
      out.push(...circleCircleIntersections(center, radius, { x: region.cx, y: region.cy }, region.r));
    } else {
      const pts = regionVertices(region);
      for (let i = 0; i < pts.length; i++) out.push(...circleSegmentIntersections(center, radius, pts[i], pts[(i + 1) % pts.length]));
    }
  }
  return out;
}

function arcTimeToPoint(position, velocity, omega, center, point) {
  const r0 = subtract(position, center);
  const r1 = subtract(point, center);
  const a0 = Math.atan2(r0.y, r0.x);
  const a1 = Math.atan2(r1.y, r1.x);
  const direction = -Math.sign(omega);
  const delta = mod(direction * (a1 - a0), TAU);
  if (delta < 1e-7) return Infinity;
  return delta / Math.abs(omega);
}

function nextBoundaryCrossing(position, velocity, mass, charge, bz, regions, maxDt) {
  const speed = magnitude(velocity);
  if (speed < EPS || !regions.length) return null;
  const direction = { x: velocity.x / speed, y: velocity.y / speed };
  const omega = mass > 0 ? charge * bz / mass : 0;
  const candidates = [];
  let center = null;
  let pathRadius = Infinity;
  if (Math.abs(omega) < 1e-14) {
    for (const point of regionBoundaryCandidatesStraight(position, direction, regions)) {
      candidates.push({ point, time: magnitude(subtract(point, position)) / speed });
    }
  } else {
    center = { x: position.x + velocity.y / omega, y: position.y - velocity.x / omega };
    pathRadius = speed / Math.abs(omega);
    for (const point of regionBoundaryCandidatesArc(center, pathRadius, regions)) {
      candidates.push({ point, time: arcTimeToPoint(position, velocity, omega, center, point) });
    }
  }
  candidates.sort((a, b) => a.time - b.time);
  const spatialProbe = Math.max(1e-8, speed * 1e-7);
  for (const candidate of candidates) {
    const t = candidate.time;
    if (!(t > 1e-10) || t > maxDt + 1e-10) continue;
    const probeTime = Math.min(Math.max(spatialProbe / speed, 1e-10), t * 0.25, Math.max(maxDt - t, 1e-10) * 0.25 + 1e-10);
    const before = moveInUniformField(position, velocity, mass, charge, bz, Math.max(0, t - probeTime)).position;
    const after = moveInUniformField(position, velocity, mass, charge, bz, t + probeTime).position;
    const bBefore = magneticFieldAt(before, regions);
    const bAfter = magneticFieldAt(after, regions);
    if (Math.abs(bBefore - bAfter) > 1e-9) return { time: t, point: candidate.point };
  }
  return null;
}

export function advanceParticle(particle, regions, dt) {
  if (!particle || !(dt > 0)) return;
  let remaining = dt;
  let eventCount = 0;
  while (remaining > 1e-14 && eventCount < 24) {
    const speed = Math.hypot(particle.vx, particle.vy);
    const probe = speed > EPS ? 1e-8 / speed : 0;
    const probePosition = {
      x: particle.x + particle.vx * probe,
      y: particle.y + particle.vy * probe
    };
    const bz = magneticFieldAt(probePosition, regions);
    const crossing = nextBoundaryCrossing(
      { x: particle.x, y: particle.y },
      { x: particle.vx, y: particle.vy },
      particle.m, particle.q, bz, regions, remaining
    );
    const step = crossing ? Math.max(0, crossing.time) : remaining;
    const moved = moveInUniformField(
      { x: particle.x, y: particle.y },
      { x: particle.vx, y: particle.vy },
      particle.m, particle.q, bz, step
    );
    particle.x = moved.position.x;
    particle.y = moved.position.y;
    particle.vx = moved.velocity.x;
    particle.vy = moved.velocity.y;
    particle.t = (particle.t || 0) + step;
    remaining -= step;
    if (!crossing) break;
    eventCount++;
    // Nudge only the position by a negligible amount in the direction of travel
    // to avoid repeatedly detecting the same boundary intersection.
    const vNow = Math.hypot(particle.vx, particle.vy);
    if (vNow > EPS) {
      particle.x += particle.vx / vNow * 1e-10;
      particle.y += particle.vy / vNow * 1e-10;
    }
    if (step < 1e-14) break;
  }
  if (!Array.isArray(particle.trail)) particle.trail = [];
  const last = particle.trail[particle.trail.length - 1];
  if (!last || Math.hypot(last.x - particle.x, last.y - particle.y) > 1e-7) {
    particle.trail.push({ x: particle.x, y: particle.y });
    if (particle.trail.length > 6000) particle.trail.splice(0, particle.trail.length - 6000);
  }
}

export function createParticle(overrides = {}) {
  return {
    id: overrides.id || `p-${Math.random().toString(36).slice(2, 9)}`,
    name: overrides.name || '质子',
    x: overrides.x ?? -0.25,
    y: overrides.y ?? 0,
    m: overrides.m ?? 1.6726219e-27,
    q: overrides.q ?? 1.602176634e-19,
    vx: overrides.vx ?? 2e6,
    vy: overrides.vy ?? 0,
    t: 0,
    color: overrides.color || '#f7c86a',
    trail: overrides.trail || []
  };
}

export function cloneParticle(particle) {
  return { ...particle, trail: particle.trail.map(p => ({ ...p })) };
}
