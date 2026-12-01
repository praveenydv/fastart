import { CurvePoint, ToneCurveChannel, ToneCurvesConfig } from '../types/project';

export const DEFAULT_CURVE_POINTS: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];

export function sortAndClampCurvePoints(points?: CurvePoint[]): CurvePoint[] {
  if (!points || points.length < 2) return DEFAULT_CURVE_POINTS;
  const sorted = [...points]
    .map((p) => ({
      x: Math.max(0, Math.min(1, p.x)),
      y: Math.max(0, Math.min(1, p.y)),
    }))
    .sort((a, b) => a.x - b.x);

  // Deduplicate nearly identical x values
  const deduped: CurvePoint[] = [];
  for (const pt of sorted) {
    if (deduped.length === 0 || pt.x - deduped[deduped.length - 1].x > 0.015) {
      deduped.push(pt);
    } else if (deduped.length > 0 && pt === sorted[sorted.length - 1]) {
      deduped[deduped.length - 1] = pt;
    }
  }
  return deduped.length >= 2 ? deduped : DEFAULT_CURVE_POINTS;
}

/**
 * Fritsch-Carlson monotone cubic Hermite spline evaluator.
 * Guarantees smooth C1 continuity with zero overshoot outside control point bounds.
 */
export function evaluateMonotoneSpline(rawPoints: CurvePoint[] | undefined, x: number): number {
  const pts = sortAndClampCurvePoints(rawPoints);
  const n = pts.length;
  if (x <= pts[0].x) return pts[0].y;
  if (x >= pts[n - 1].x) return pts[n - 1].y;

  const dx: number[] = new Array(n - 1);
  const dy: number[] = new Array(n - 1);
  const m: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(1e-5, pts[i + 1].x - pts[i].x);
    dy[i] = pts[i + 1].y - pts[i].y;
    m[i] = dy[i] / dx[i];
  }

  const tangents: number[] = new Array(n);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      const common = dx[i - 1] + dx[i];
      tangents[i] = (3 * common) / ((common + dx[i]) / m[i - 1] + (common + dx[i - 1]) / m[i]);
    }
  }

  // Clamp tangents to prevent overshoot
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const hyp = Math.hypot(a, b);
      if (hyp > 3) {
        const scale = 3 / hyp;
        tangents[i] = scale * a * m[i];
        tangents[i + 1] = scale * b * m[i];
      }
    }
  }

  // Find segment
  let seg = 0;
  for (let i = 0; i < n - 1; i++) {
    if (x >= pts[i].x && x <= pts[i + 1].x) {
      seg = i;
      break;
    }
  }

  const h = dx[seg];
  const t = (x - pts[seg].x) / h;
  const t2 = t * t;
  const t3 = t2 * t;

  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const y =
    h00 * pts[seg].y +
    h10 * h * tangents[seg] +
    h01 * pts[seg + 1].y +
    h11 * h * tangents[seg + 1];

  return Math.max(0, Math.min(1, y));
}

export function isChannelCurveModified(points?: CurvePoint[]): boolean {
  if (!points || points.length === 0) return false;
  if (points.length > 2) return true;
  if (points.length === 2) {
    return (
      Math.abs(points[0].x) > 0.005 ||
      Math.abs(points[0].y) > 0.005 ||
      Math.abs(points[1].x - 1) > 0.005 ||
      Math.abs(points[1].y - 1) > 0.005
    );
  }
  return false;
}

export function isToneCurveActive(curves?: ToneCurvesConfig): boolean {
  if (!curves) return false;
  const channels: ToneCurveChannel[] = ['rgb', 'r', 'g', 'b'];
  return channels.some((ch) => isChannelCurveModified(curves[ch]));
}

/**
 * Builds a 256x1 RGBA8 1D LUT composing Master RGB curve + individual R/G/B curves.
 */
export function buildCurveLut256(curves?: ToneCurvesConfig): Uint8Array {
  const rgba = new Uint8Array(256 * 4);
  const rgbPts = curves?.rgb;
  const rPts = curves?.r;
  const gPts = curves?.g;
  const bPts = curves?.b;

  const hasRgb = isChannelCurveModified(rgbPts);
  const hasR = isChannelCurveModified(rPts);
  const hasG = isChannelCurveModified(gPts);
  const hasB = isChannelCurveModified(bPts);

  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    const master = hasRgb ? evaluateMonotoneSpline(rgbPts, x) : x;
    const rOut = hasR ? evaluateMonotoneSpline(rPts, master) : master;
    const gOut = hasG ? evaluateMonotoneSpline(gPts, master) : master;
    const bOut = hasB ? evaluateMonotoneSpline(bPts, master) : master;

    const idx = i * 4;
    rgba[idx] = Math.max(0, Math.min(255, Math.round(rOut * 255)));
    rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(gOut * 255)));
    rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(bOut * 255)));
    rgba[idx + 3] = 255;
  }
  return rgba;
}
