import { ExtrudeGeometry, Path, Shape } from 'three';

const FULL_CIRCLE = Math.PI * 2;
const TWELVE_OCLOCK = Math.PI / 2;

export function studioDialSweep(value: number) {
  const percent = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  const fraction = percent / 100;
  return {
    percent,
    fraction,
    startAngle: TWELVE_OCLOCK,
    endAngle: TWELVE_OCLOCK - FULL_CIRCLE * fraction,
    full: percent === 100,
    visible: percent > 0
  };
}

/** The annular inlay stays inside the source dial's metal graduation rim. */
export function studioDialDimensions(diameter: number, track = false) {
  const size = Number.isFinite(diameter) && diameter > 0 ? diameter : 1;
  return {
    innerRadius: size * (track ? 0.363 : 0.368),
    outerRadius: size * (track ? 0.424 : 0.419),
    depth: size * (track ? 0.006 : 0.012),
    bevel: size * (track ? 0.001 : 0.0015),
    lift: size * (track ? 0 : 0.006)
  };
}

/** Closed, bevelled arc geometry, including the radial end faces of partial arcs. */
export function createStudioDialArcGeometry(value: number, diameter: number, track = false) {
  const sweep = studioDialSweep(value);
  if (!sweep.visible) return null;
  const { innerRadius, outerRadius, depth, bevel } = studioDialDimensions(diameter, track);
  // Near 0/100%, do not let the bevel swallow the true tiny arc or remaining gap.
  const edgeBevel = sweep.full ? bevel : Math.min(
    bevel, innerRadius * FULL_CIRCLE * Math.min(sweep.fraction, 1 - sweep.fraction) / 4
  );
  const shape = new Shape();
  shape.absarc(0, 0, outerRadius, sweep.startAngle, sweep.endAngle, true);
  if (sweep.full) {
    // A real hole avoids overlapping radial caps or a seam at exactly 100%.
    const hole = new Path();
    hole.absarc(0, 0, innerRadius, sweep.startAngle, sweep.startAngle + FULL_CIRCLE, false);
    shape.holes.push(hole);
  } else {
    shape.lineTo(innerRadius * Math.cos(sweep.endAngle), innerRadius * Math.sin(sweep.endAngle));
    shape.absarc(0, 0, innerRadius, sweep.endAngle, sweep.startAngle, false);
    shape.closePath();
  }
  return new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: edgeBevel,
    bevelSize: edgeBevel,
    bevelSegments: 2,
    steps: 1,
    curveSegments: 64
  });
}
