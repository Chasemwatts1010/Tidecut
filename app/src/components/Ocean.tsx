// The Tidecut ocean look: deep-water gradients with layered wave lines, drawn with react-native-svg
// (no extra native modules), so they look the same on iPhone and on the web.

import { useId, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

export const OCEAN = {
  deep: '#061E36',
  navy: '#0B3B66',
  blue: '#1268B3',
  teal: '#1A9BB5',
  foam: 'rgba(255,255,255,0.10)',
  sand: '#F2D49B',
};

/** A wave line across a 400-wide box, `y` from the top, `amp` high. */
function wave(y: number, amp: number, phase: number, h: number): string {
  let d = `M0 ${y}`;
  for (let x = 0; x <= 400; x += 50) {
    const cy = y + Math.sin((x / 400) * Math.PI * 2 + phase) * amp;
    d += ` S${x - 25} ${cy - amp * 0.4} ${x} ${cy}`;
  }
  return `${d} L400 ${h} L0 ${h} Z`;
}

/** Fills its parent: a diagonal gradient and, optionally, soft waves along the bottom. */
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
            <Path d={wave(height * 0.72, 7, 0.4, height)} fill="rgba(255,255,255,0.06)" />
            <Path d={wave(height * 0.82, 6, 2.1, height)} fill="rgba(255,255,255,0.07)" />
            <Path d={wave(height * 0.91, 5, 4.0, height)} fill="rgba(255,255,255,0.08)" />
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
  if (score === null) return { from: OCEAN.navy, to: OCEAN.blue };
  if (score >= 8) return { from: '#0B5E3B', to: '#1A9B6C' };
  if (score >= 5) return { from: '#0B3B66', to: '#1A9BB5' };
  return { from: '#3A2340', to: '#8A3B4A' };
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: 22, overflow: 'hidden', padding: 20,
    shadowColor: '#061E36', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 6,
  },
});
