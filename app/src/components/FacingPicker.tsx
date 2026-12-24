// Set the direction a beach faces: drag the arrow (or use the buttons) so it points out to sea.

import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { Text } from './Text';
import Svg, { Circle, G, Line, Polygon, Text as SvgText } from 'react-native-svg';

import { bearingFromTouch, facingLabel, normalizeDeg, pointAt } from '../lib/facing';
import { usePalette } from './ui';
import { t } from '../lib/i18n';

interface Props {
  value: number;
  onChange: (deg: number) => void;
  /** Drawn under the compass, e.g. a small map of the beach. */
  background?: ReactNode;
  size?: number;
}

export function FacingPicker({ value, onChange, background, size = 260 }: Props) {
  const p = usePalette();
  const c = size / 2;
  const r = c - 18;

  // Touch or drag anywhere on the compass: the arrow points at your finger.
  const update = (e: GestureResponderEvent) => {
    const { locationX, locationY } = e.nativeEvent;
    const dx = locationX - c;
    const dy = locationY - c;
    if (Math.hypot(dx, dy) > 12) onChange(bearingFromTouch(dx, dy));
  };

  // The arrow stops inside the N/E/S/W letters so they stay readable.
  const tip = pointAt(value, r - 56);
  const head = [pointAt(value, r - 40), pointAt(value - 11, r - 64), pointAt(value + 11, r - 64)]
    .map((q) => `${c + q.x},${c + q.y}`).join(' ');
  const nudge = (d: number) => onChange(normalizeDeg(value + d));

  return (
    <View style={{ alignItems: 'center', gap: 10 }}>
      <View
        style={{ width: size, height: size, borderRadius: c, overflow: 'hidden', backgroundColor: p.card }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t('Direction the beach faces')}
        accessibilityValue={{ text: facingLabel(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => nudge(e.nativeEvent.actionName === 'increment' ? 5 : -5)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false /* don't let the scroll view take the drag */}
        onResponderGrant={update}
        onResponderMove={update}
      >
        {background ? <View style={StyleSheet.absoluteFill} pointerEvents="none">{background}</View> : null}
        <Svg width={size} height={size} pointerEvents="none">
          <Circle cx={c} cy={c} r={r} stroke={p.border} strokeWidth={2} fill={background ? 'rgba(255,255,255,0.15)' : 'none'} />
          {Array.from({ length: 36 }, (_, i) => i * 10).map((d) => {
            const a = pointAt(d, r);
            const b = pointAt(d, r - (d % 90 === 0 ? 12 : 6));
            return <Line key={d} x1={c + a.x} y1={c + a.y} x2={c + b.x} y2={c + b.y} stroke={p.muted} strokeWidth={d % 90 === 0 ? 2 : 1} />;
          })}
          {(['N', 'E', 'S', 'W'] as const).map((l, i) => {
            const q = pointAt(i * 90, r - 26);
            return (
              <G key={l}>
                {background ? <Circle cx={c + q.x} cy={c + q.y} r={11} fill={p.card} opacity={0.85} /> : null}
                <SvgText x={c + q.x} y={c + q.y + 5} fontSize={15} fontWeight="700" fill={p.text} textAnchor="middle">
                  {l}
                </SvgText>
              </G>
            );
          })}
          <G>
            <Line x1={c} y1={c} x2={c + tip.x} y2={c + tip.y} stroke={p.accent} strokeWidth={6} strokeLinecap="round" />
            <Polygon points={head} fill={p.accent} />
            <Circle cx={c} cy={c} r={9} fill={p.accent} stroke="#fff" strokeWidth={2} />
          </G>
        </Svg>
      </View>
      <View style={styles.row}>
        <Pressable onPress={() => nudge(-5)} style={[styles.nudge, { borderColor: p.accent }]} accessibilityLabel={t('Turn left 5 degrees')} accessibilityRole="button">
          <Text style={{ color: p.accent, fontWeight: '700' }}>−5°</Text>
        </Pressable>
        <Text style={[styles.label, { color: p.text }]}>{t('Faces {{facingLabel}}', { facingLabel: facingLabel(value) })}</Text>
        <Pressable onPress={() => nudge(5)} style={[styles.nudge, { borderColor: p.accent }]} accessibilityLabel={t('Turn right 5 degrees')} accessibilityRole="button">
          <Text style={{ color: p.accent, fontWeight: '700' }}>+5°</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  nudge: { borderWidth: 1.5, borderRadius: 22, width: 52, height: 44, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 18, fontWeight: '700', minWidth: 150, textAlign: 'center' },
});
