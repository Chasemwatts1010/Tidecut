// 7-day tide + surf chart. Scrolls sideways; tap a score dot to jump to that low tide.

import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import {
  HOUR, M_TO_FT, daylightSpans, ms, scoreColor, tideCurve, type BestWindow, type Units,
} from '../lib/forecast';
import type { MarineHour, ScoredLow, SunDay, TidePoint } from '../lib/types';
import { midnightsBetween, usableZone } from '../lib/zone';
import { usePalette } from './ui';

const PX_PER_HOUR = 6;      // ~144 px per day
const TIDE_TOP = 22;
const TIDE_H = 150;
const GAP = 30;
const SURF_H = 56;
const AXIS_H = 20;
const HEIGHT = TIDE_TOP + TIDE_H + GAP + SURF_H + AXIS_H;
const LEFT = 34;            // room for y-axis labels

interface Props {
  tides: TidePoint[];
  marine: MarineHour[];
  sun: SunDay[];
  lows: ScoredLow[];
  best: BestWindow | null;
  units: Units;
  now: number;
  days?: number;
  /** The beach's IANA zone: day lines and labels follow the beach's calendar. */
  timeZone?: string | null;
  onSelectLow?: (time: string) => void;
}

export function TideChart({ tides, marine, sun, lows, best, units, now, days = 7, onSelectLow, timeZone }: Props) {
  const p = usePalette();

  const model = useMemo(() => {
    const start = Math.floor((now - 2 * HOUR) / HOUR) * HOUR;
    const end = start + days * 24 * HOUR + 4 * HOUR;
    const width = LEFT + ((end - start) / HOUR) * PX_PER_HOUR + 12;
    const x = (t: number) => LEFT + ((t - start) / HOUR) * PX_PER_HOUR;

    // Tide scale (always computed in feet; labels converted).
    const curve = tideCurve(tides, start, end);
    const heights = curve.map((c) => c.ft);
    const lo = Math.floor(Math.min(0, ...heights));
    const hi = Math.ceil(Math.max(1, ...heights));
    const yTide = (ft: number) => TIDE_TOP + TIDE_H - ((ft - lo) / (hi - lo)) * TIDE_H;
    const baseY = yTide(lo);
    const line = curve.map((c, i) => `${i ? 'L' : 'M'}${x(c.t).toFixed(1)},${yTide(c.ft).toFixed(1)}`).join('');
    const area = curve.length
      ? `${line}L${x(curve[curve.length - 1].t).toFixed(1)},${baseY}L${x(curve[0].t).toFixed(1)},${baseY}Z`
      : '';

    // Surf scale in the display unit.
    const surfTop = TIDE_TOP + TIDE_H + GAP;
    const toUnit = (m: number) => (units === 'ft' ? m * M_TO_FT : m);
    const surf = marine
      .filter((m) => m.wave_height_m !== null && ms(m.time) >= start && ms(m.time) <= end)
      .map((m) => ({ t: ms(m.time), v: toUnit(m.wave_height_m as number) }));
    const surfMax = Math.max(units === 'ft' ? 4 : 1.2, ...surf.map((s) => s.v));
    const ySurf = (v: number) => surfTop + SURF_H - (v / surfMax) * SURF_H;

    // Nights: the gaps between daylight spans, clipped to the chart.
    const spans = daylightSpans(sun);
    const nights: { a: number; b: number }[] = [];
    let cursor = start;
    for (const s of spans) {
      if (s.end < start || s.start > end) continue;
      if (s.start > cursor) nights.push({ a: cursor, b: s.start });
      cursor = Math.max(cursor, s.end);
    }
    if (spans.length && cursor < end && cursor < spans[spans.length - 1].end + 24 * HOUR) {
      nights.push({ a: cursor, b: end });
    }

    // Local midnights for day labels.
    const midnights = midnightsBetween(start, end, usableZone(timeZone));

    const tideTicks = [lo, (lo + hi) / 2, hi];
    return { start, end, width, x, yTide, line, area, surf, ySurf, surfTop, surfMax, nights, midnights, tideTicks };
  }, [tides, marine, sun, units, now, days, timeZone]);

  const { x, yTide, ySurf, surfTop } = model;
  const visibleLows = lows.filter((l) => ms(l.time) >= model.start && ms(l.time) <= model.end);
  const fmtTide = (ft: number) => (units === 'ft' ? `${ft.toFixed(ft % 1 ? 1 : 0)}` : (ft / M_TO_FT).toFixed(1));

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Svg width={model.width} height={HEIGHT}>
          {model.nights.map((n, i) => (
            <Rect key={`n${i}`} x={x(n.a)} y={0} width={x(n.b) - x(n.a)} height={HEIGHT - AXIS_H} fill={p.night} />
          ))}

          {best ? (
            <Rect x={x(best.start)} y={0} width={x(best.end) - x(best.start)} height={HEIGHT - AXIS_H}
              fill={scoreColor(best.low.score)} opacity={0.18} />
          ) : null}

          {model.midnights.map((t) => (
            <G key={t}>
              <Line x1={x(t)} x2={x(t)} y1={0} y2={HEIGHT - AXIS_H} stroke={p.border} strokeWidth={1} />
              <SvgText x={x(t) + 4} y={HEIGHT - 6} fontSize={11} fill={p.muted}>
                {new Date(t + HOUR).toLocaleDateString([], { weekday: 'short', day: 'numeric', timeZone: usableZone(timeZone) })}
              </SvgText>
            </G>
          ))}

          {/* y-axis labels */}
          {model.tideTicks.map((ft) => (
            <G key={`tt${ft}`}>
              <Line x1={LEFT} x2={model.width} y1={yTide(ft)} y2={yTide(ft)} stroke={p.border} strokeDasharray="2,4" />
              <SvgText x={LEFT - 4} y={yTide(ft) + 4} fontSize={10} fill={p.muted} textAnchor="end">{fmtTide(ft)}</SvgText>
            </G>
          ))}
          <SvgText x={4} y={12} fontSize={10} fill={p.muted}>Tide ({units})</SvgText>
          <SvgText x={4} y={surfTop - 4} fontSize={10} fill={p.muted}>Surf ({units})</SvgText>
          <SvgText x={LEFT - 4} y={surfTop + 10} fontSize={10} fill={p.muted} textAnchor="end">
            {model.surfMax.toFixed(units === 'ft' ? 0 : 1)}
          </SvgText>

          <Path d={model.area} fill={p.tideFill} />
          <Path d={model.line} stroke={p.tide} strokeWidth={2} fill="none" />

          {model.surf.map((s) => (
            <Rect key={`s${s.t}`} x={x(s.t) - PX_PER_HOUR / 2 + 0.5} y={ySurf(s.v)} width={PX_PER_HOUR - 1}
              height={surfTop + SURF_H - ySurf(s.v)} fill={p.surf} opacity={0.75} />
          ))}

          {now >= model.start && now <= model.end ? (
            <G>
              <Line x1={x(now)} x2={x(now)} y1={0} y2={HEIGHT - AXIS_H} stroke={p.text} strokeWidth={1.5} strokeDasharray="4,3" />
              <SvgText x={x(now) + 3} y={10} fontSize={10} fill={p.text}>now</SvgText>
            </G>
          ) : null}

          {visibleLows.map((l) => {
            const cx = x(ms(l.time));
            const cy = Math.min(yTide(l.height_ft), TIDE_TOP + TIDE_H - 12);
            return (
              <G key={l.time} onPress={onSelectLow ? () => onSelectLow(l.time) : undefined}>
                <Circle cx={cx} cy={cy} r={11} fill={scoreColor(l.score)} stroke={p.card} strokeWidth={2} />
                <SvgText x={cx} y={cy + 4} fontSize={11} fontWeight="bold" fill="#fff" textAnchor="middle">
                  {l.score}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </ScrollView>
      <View style={styles.legend}>
        <Legend color={p.tide} label="Tide" />
        <Legend color={p.surf} label="Wave height" />
        <Legend color={p.muted} label="Night (shaded)" faint />
        <Legend color="#66bd63" label="Score at each low tide" round />
      </View>
    </View>
  );
}

function Legend({ color, label, round, faint }: { color: string; label: string; round?: boolean; faint?: boolean }) {
  const p = usePalette();
  return (
    <View style={styles.legendItem}>
      <View style={{ width: 10, height: 10, borderRadius: round ? 5 : 2, backgroundColor: color, opacity: faint ? 0.3 : 1 }} />
      <Text style={{ color: p.muted, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
});
