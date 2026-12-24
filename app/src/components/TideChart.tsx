// 7-day tide + surf chart. Scrolls sideways; tap a score dot to jump to that low tide.

import { useId, useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { FONTS, Text } from './Text';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';

import {
  HOUR, M_TO_FT, daylightSpans, ms, tideCurve, type BestWindow, type Units,
} from '../lib/forecast';
import type { MarineHour, ScoredLow, SunDay, TidePoint } from '../lib/types';
import { midnightsBetween, usableZone } from '../lib/zone';
import { scoreNeon, usePalette } from './ui';
import { appLocale, t } from '../lib/i18n';

const PX_PER_HOUR = 6;      // ~144 px per day
const TIDE_TOP = 34;
const TIDE_H = 160;
const GAP = 30;
const SURF_H = 56;
const AXIS_H = 26;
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
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');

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

  const g = (n: string) => `${n}${uid}`;
  const bottom = HEIGHT - AXIS_H;
  const bestColor = p.accent;

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Svg width={model.width} height={HEIGHT}>
          <Defs>
            <LinearGradient id={g('line')} x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#4FD1C5" />
              <Stop offset="0.5" stopColor="#6FE3D6" />
              <Stop offset="1" stopColor="#3BA7C9" />
            </LinearGradient>
            <LinearGradient id={g('fill')} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#4FD1C5" stopOpacity={0.36} />
              <Stop offset="0.6" stopColor="#2B6F6A" stopOpacity={0.12} />
              <Stop offset="1" stopColor="#2B6F6A" stopOpacity={0} />
            </LinearGradient>
            <LinearGradient id={g('surf')} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#C9D6E3" />
              <Stop offset="1" stopColor="#5E6E80" stopOpacity={0.5} />
            </LinearGradient>
            <LinearGradient id={g('best')} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={bestColor} stopOpacity={0.34} />
              <Stop offset="1" stopColor={bestColor} stopOpacity={0.02} />
            </LinearGradient>
          </Defs>

          {model.nights.map((n, i) => (
            <Rect key={`n${i}`} x={x(n.a)} y={0} width={x(n.b) - x(n.a)} height={bottom} fill={p.night} />
          ))}

          {best ? (
            <G>
              <Rect x={x(best.start)} y={0} width={x(best.end) - x(best.start)} height={bottom} rx={8} fill={`url(#${g('best')})`} />
              <Rect x={(x(best.start) + x(best.end)) / 2 - 30} y={4} width={60} height={18} rx={4} fill={bestColor} />
              <SvgText x={(x(best.start) + x(best.end)) / 2} y={17.5} fontSize={13} fontFamily={FONTS.display} fill="#1A1206"
                textAnchor="middle" letterSpacing={1.2}>{t('DIG HERE')}</SvgText>
            </G>
          ) : null}

          {model.midnights.map((mid) => (
            <G key={mid}>
              <Line x1={x(mid)} x2={x(mid)} y1={0} y2={bottom} stroke="rgba(255,255,255,0.07)" strokeWidth={1} />
              <SvgText x={x(mid) + 6} y={HEIGHT - 8} fontSize={11} fontFamily={FONTS.extrabold} fill={p.muted} letterSpacing={0.8}>
                {new Date(mid + HOUR).toLocaleDateString(appLocale(), { weekday: 'short', day: 'numeric', timeZone: usableZone(timeZone) }).toUpperCase()}
              </SvgText>
            </G>
          ))}

          {/* y-axis labels: faint, out of the way */}
          {model.tideTicks.map((ft) => (
            <G key={`tt${ft}`}>
              <Line x1={LEFT} x2={model.width} y1={yTide(ft)} y2={yTide(ft)} stroke="rgba(255,255,255,0.05)" />
              <SvgText x={LEFT - 6} y={yTide(ft) + 4} fontSize={10} fontFamily={FONTS.bold} fill={p.muted} textAnchor="end">{fmtTide(ft)}</SvgText>
            </G>
          ))}
          <SvgText x={4} y={14} fontSize={10} fontFamily={FONTS.black} fill={p.tide} letterSpacing={1}>{t('TIDE {{unit}}', { unit: units.toUpperCase() })}</SvgText>
          <SvgText x={4} y={surfTop - 6} fontSize={10} fontFamily={FONTS.black} fill="#C9D6E3" letterSpacing={1}>{t('SURF {{unit}}', { unit: units.toUpperCase() })}</SvgText>
          <SvgText x={LEFT - 6} y={surfTop + 10} fontSize={10} fontFamily={FONTS.bold} fill={p.muted} textAnchor="end">
            {model.surfMax.toFixed(units === 'ft' ? 0 : 1)}
          </SvgText>

          <Path d={model.area} fill={`url(#${g('fill')})`} />
          {/* Glow: wide faint strokes under the line. */}
          <Path d={model.line} stroke="#4FD1C5" strokeOpacity={0.10} strokeWidth={14} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <Path d={model.line} stroke="#4FD1C5" strokeOpacity={0.22} strokeWidth={7} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <Path d={model.line} stroke={`url(#${g('line')})`} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />

          {model.surf.map((s) => {
            const h = surfTop + SURF_H - ySurf(s.v);
            return (
              <Rect key={`s${s.t}`} x={x(s.t) - PX_PER_HOUR / 2 + 1} y={ySurf(s.v)} width={PX_PER_HOUR - 2}
                height={h} rx={Math.min(2, h / 2)} fill={`url(#${g('surf')})`} />
            );
          })}

          {now >= model.start && now <= model.end ? (
            <G>
              <Line x1={x(now)} x2={x(now)} y1={24} y2={bottom} stroke="#ffffff" strokeOpacity={0.85} strokeWidth={1.5} />
              <Rect x={x(now) - 18} y={24} width={36} height={16} rx={8} fill="#ffffff" />
              <SvgText x={x(now)} y={35.5} fontSize={9} fontFamily={FONTS.black} fill="#0B0D10" textAnchor="middle" letterSpacing={1}>{t('NOW')}</SvgText>
            </G>
          ) : null}

          {visibleLows.map((l) => {
            const cx = x(ms(l.time));
            const cy = Math.min(yTide(l.height_ft), TIDE_TOP + TIDE_H - 14);
            const c = scoreNeon(l.score);
            return (
              <G key={l.time} onPress={onSelectLow ? () => onSelectLow(l.time) : undefined}>
                <Circle cx={cx} cy={cy} r={19} fill={c} opacity={0.14} />
                <Circle cx={cx} cy={cy} r={13} fill="#0B0D10" stroke={c} strokeWidth={2.5} />
                <SvgText x={cx} y={cy + 6} fontSize={18} fontFamily={FONTS.display} fill={c} textAnchor="middle">
                  {l.score}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </ScrollView>
      <View style={styles.legend}>
        <Legend color={p.tide} label={t('Tide')} />
        <Legend color="#C9D6E3" label={t('Wave height')} />
        <Legend color="#FFC83D" label={t('Dig rating (gold is best)')} round />
        <Legend color="#000" label={t('Night')} faint />
      </View>
    </View>
  );
}

function Legend({ color, label, round, faint }: { color: string; label: string; round?: boolean; faint?: boolean }) {
  const p = usePalette();
  return (
    <View style={styles.legendItem}>
      <View style={{ width: 10, height: 10, borderRadius: round ? 5 : 3, backgroundColor: color,
        borderWidth: faint ? 1 : 0, borderColor: 'rgba(255,255,255,0.25)', shadowColor: color, shadowOpacity: faint ? 0 : 0.9, shadowRadius: 5 }} />
      <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
});
