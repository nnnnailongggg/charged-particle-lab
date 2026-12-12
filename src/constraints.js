const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

function distance(a, b) {
  return Math.hypot(Number(a?.x) - Number(b?.x), Number(a?.y) - Number(b?.y));
}

/** List the finite geometric lengths that can serve as a reference in a ratio constraint. */
export function getFieldReferenceMeasures(field) {
  if (!field || field.enabled === false) return [];
  if (field.arc) {
    const radius = Number(field.r ?? field.arc.radius);
    return positive(radius) ? [{ key: 'arcRadius', label: '圆弧半径 R', value: radius }] : [];
  }
  if (field.shape === 'arcCorner') {
    const radius = Number(field.r);
    return positive(radius) ? [{ key: 'arcRadius', label: '四分之一圆弧半径 R', value: radius }] : [];
  }
  if (field.shape === 'circle') {
    const radius = Number(field.r);
    return positive(radius) ? [
      { key: 'radius', label: '磁场半径 R', value: radius },
      { key: 'diameter', label: '磁场直径 2R', value: 2 * radius }
    ] : [];
  }
  if (field.shape === 'rect') {
    const w = Number(field.w), h = Number(field.h);
    const result = [];
    if (positive(w)) result.push({ key: 'width', label: '矩形宽度', value: w });
    if (positive(h)) result.push({ key: 'height', label: '矩形高度', value: h });
    if (positive(w) && positive(h)) result.push({ key: 'diagonal', label: '矩形对角线', value: Math.hypot(w, h) });
    return result;
  }
  if (field.shape === 'strip') {
    const width = Number(field.width);
    return positive(width) ? [{ key: 'stripWidth', label: '条带宽度', value: width }] : [];
  }
  if (field.shape === 'triangle' || field.shape === 'polygon') {
    const points = Array.isArray(field.points) ? field.points : [];
    const result = [];
    const count = Math.min(points.length, 26);
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % points.length;
      const a = String.fromCharCode(65 + i), b = String.fromCharCode(65 + j);
      const value = distance(points[i], points[j]);
      if (positive(value)) result.push({ key: 'side' + a + b, label: '边 ' + a + b, value });
    }
    return result;
  }
  return [];
}

export function getFieldReferenceMeasure(field, key) {
  return getFieldReferenceMeasures(field).find(item => item.key === key) || null;
}

/**
 * Enforce r_orbit = ratio * L by solving one free physical parameter.
 * In this 2-D model B is perpendicular to the plane, so the particle velocity is
 * perpendicular to B and r = m v / (|q| B).
 */
export function solveOrbitRadiusRatio({ field, particle, measureKey, ratio, adjust = 'speed' }) {
  const measure = getFieldReferenceMeasure(field, measureKey);
  if (!measure) throw new Error('当前磁场没有可用的几何参照量，请重新选择参照量。');
  const factor = Number(ratio);
  if (!positive(factor) || factor > 10000) throw new Error('比例必须是大于 0 且不超过 10000 的数值。');
  const m = Number(particle?.m), q = Number(particle?.q), v = Number(particle?.v), B = Math.abs(Number(field?.B));
  if (!positive(m)) throw new Error('粒子质量 m 必须大于 0。');
  if (!Number.isFinite(q) || q === 0) throw new Error('中性粒子 q = 0，不能通过磁场形成圆周运动。');
  const targetRadius = factor * measure.value;
  if (!positive(targetRadius)) throw new Error('目标轨迹半径无效，请检查比例和几何尺寸。');

  const nextField = { ...field };
  const nextParticle = { ...particle };
  if (adjust === 'speed') {
    if (!positive(B)) throw new Error('当前磁感应强度 B 为 0，无法通过调整速度得到圆形轨迹。请先设置非零磁场，或改为自动调整磁感应强度。');
    const nextSpeed = targetRadius * Math.abs(q) * B / m;
    if (!positive(nextSpeed) || !Number.isFinite(nextSpeed)) throw new Error('计算出的粒子速度超出可用数值范围。');
    nextParticle.v = nextSpeed;
    const angle = Number(nextParticle.angle) || 0;
    nextParticle.vx = nextSpeed * Math.cos(angle * Math.PI / 180);
    nextParticle.vy = nextSpeed * Math.sin(angle * Math.PI / 180);
  } else if (adjust === 'field') {
    if (!positive(v)) throw new Error('当前粒子速度 v 必须大于 0，才能通过调整磁感应强度得到目标轨迹半径。');
    const nextB = m * v / (Math.abs(q) * targetRadius);
    if (!positive(nextB) || !Number.isFinite(nextB)) throw new Error('计算出的磁感应强度超出可用数值范围。');
    nextField.B = nextB;
  } else if (adjust === 'none') {
    if (!positive(v) || !positive(B)) throw new Error('检查比例时，速度 v 和磁感应强度 B 都必须大于 0。');
  } else {
    throw new Error('未知的自动调整方式。');
  }

  const actualRadius = m * Number(nextParticle.v) / (Math.abs(q) * Math.abs(Number(nextField.B)));
  const relativeError = Math.abs(actualRadius - targetRadius) / targetRadius;
  if (!Number.isFinite(actualRadius)) throw new Error('当前参数无法计算有效的轨迹半径。');
  if (adjust === 'none' && relativeError > 1e-6) throw new Error('题目给定的速度和磁感应强度与目标比例不一致；由于两者都被固定，系统不能擅自修改。');
  if (adjust !== 'none' && relativeError > 1e-9) throw new Error('比例约束未能达到数值精度要求，请检查参数。');
  return {
    field: nextField,
    particle: nextParticle,
    measure,
    ratio: factor,
    targetRadius,
    actualRadius,
    adjust,
  };
}
