// The Tidecut ocean look: deep-water gradients with layered wave lines, drawn with react-native-svg
// (no extra native modules), so they look the same on iPhone and on the web.

import { useId, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

export const OCEAN = {
  deep: '#08090B',
  navy: '#14171C',
  blue: '#3A4350',
  teal: '#2B6F6A',
  violet: '#5A4A2A',
  foam: 'rgba(255,255,255,0.10)',
  sand: '#F2B33D',
};

/** Topographic contour rings around (cx, cy): the treasure-map texture behind hero panels. */
function contour(cx: number, cy: number, r: number, seed: number): string {
  const pts: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const k = 1 + 0.16 * Math.sin(a * 3 + seed) + 0.09 * Math.sin(a * 5 + seed * 1.7);
    pts.push(`${i ? 'L' : 'M'}${(cx + Math.cos(a) * r * k * 1.35).toFixed(1)} ${(cy + Math.sin(a) * r * k).toFixed(1)}`);
  }
  return `${pts.join('')}Z`;
}

/** Fills its parent: a diagonal gradient and, optionally, topo contour lines like a treasure map. */
export function OceanBackground({ from = OCEAN.navy, to = OCEAN.blue, waves = true, height = 200 }: {
  from?: string; to?: string; waves?: boolean; height?: number;
}) {
  const id = `g${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox={`0 0 400 ${height}`} preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={from} />
            <Stop offset="1" stopColor={to} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="400" height={height} fill={`url(#${id})`} />
        {waves ? (
          <>
            {[30, 58, 86, 114, 142, 170, 198].map((r, i) => (
              <Path key={r} d={contour(330, height * 0.3, r, 0.6)} fill="none" stroke="rgba(255,240,210,0.08)"
                strokeWidth={i === 3 ? 1.6 : 1} />
            ))}
            {[22, 44, 66].map((r) => (
              <Path key={`b${r}`} d={contour(40, height * 0.95, r, 2.4)} fill="none" stroke="rgba(255,240,210,0.06)" strokeWidth={1} />
            ))}
          </>
        ) : null}
      </Svg>
    </View>
  );
}

/** A rounded panel with the ocean gradient behind its content. */
export function OceanPanel({ children, style, from, to, waves = true }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; from?: string; to?: string; waves?: boolean;
}) {
  return (
    <View style={[styles.panel, style]}>
      <OceanBackground from={from} to={to} waves={waves} height={300} />
      {children}
    </View>
  );
}

/** Gradient stops for a score: greens for great days, ambers for fair, reds for poor; always deep at the end. */
export function scoreGradient(score: number | null): { from: string; to: string } {
  if (score === null) return { from: '#111317', to: '#2A3038' };
  if (score >= 8) return { from: '#1C1405', to: '#9C6B12' };   // gold
  if (score >= 6) return { from: '#111418', to: '#4C5866' };   // silver
  if (score >= 5) return { from: '#1A0E07', to: '#8A4320' };   // copper
  return { from: '#120E0C', to: '#4A3A30' };                   // iron
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: 22, overflow: 'hidden', padding: 20,
    borderWidth: 1, borderColor: 'rgba(255,230,180,0.14)',
    shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 22, shadowOffset: { width: 0, height: 10 }, elevation: 8,
  },
});
