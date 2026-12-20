// Hand-drawn style beach illustrations (original vector art, drawn with react-native-svg):
// sky, sun or moon, gulls, sea with foam, sand with shells and a glinting coin, and palm trees.
// The scene follows the time of day, so the app feels like a day at the beach, not a dashboard.

import { useId } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Polygon, RadialGradient, Rect, Stop } from 'react-native-svg';

export type SceneMood = 'day' | 'sunset' | 'night' | 'storm';

interface Palette {
  sky: [string, string]; sun: string; glow: string; sea: [string, string]; foam: string;
  sand: [string, string]; trunk: string; leaf: string; leafDark: string; cloud: string; gull: string;
}

const MOODS: Record<SceneMood, Palette> = {
  day: {
    sky: ['#2B86C9', '#A8DDF2'], sun: '#FFD34D', glow: '#FFF1B0', sea: ['#22B5C6', '#0C6F8E'], foam: '#FFFFFF',
    sand: ['#F6DEAA', '#E9C27F'], trunk: '#9A6433', leaf: '#34A865', leafDark: '#22834C', cloud: '#FFFFFF', gull: '#1D3B55',
  },
  sunset: {
    sky: ['#3A2363', '#FF9452'], sun: '#FFD166', glow: '#FFB36B', sea: ['#C0587A', '#2E2B5C'], foam: '#FFD9C2',
    sand: ['#F0B985', '#C98A5A'], trunk: '#5A3524', leaf: '#2E5A3E', leafDark: '#1F4030', cloud: '#FFC2A0', gull: '#2A1A3A',
  },
  night: {
    sky: ['#0A1430', '#25407A'], sun: '#F6F0D6', glow: '#9FB6E8', sea: ['#1B3A6E', '#0A1A38'], foam: '#BFD3F5',
    sand: ['#9C8B6C', '#6F6249'], trunk: '#3E2E22', leaf: '#1D4A38', leafDark: '#12352A', cloud: '#8EA3CC', gull: '#D7E2F7',
  },
  storm: {
    sky: ['#3D4756', '#8A97A6'], sun: '#E6E9EE', glow: '#C9D0D9', sea: ['#4E7484', '#24414E'], foam: '#F2F6F8',
    sand: ['#D8C39B', '#B39C74'], trunk: '#6B4A2E', leaf: '#3F7A55', leafDark: '#2C5C40', cloud: '#C3CBD5', gull: '#26323F',
  },
};

/** The mood for a local hour: night 20–5, sunset 17–19, day otherwise. */
export function moodForHour(hour: number): SceneMood {
  if (hour >= 20 || hour < 6) return 'night';
  if (hour >= 17) return 'sunset';
  return 'day';
}

/** One frond, pointing right from the crown and drooping at the tip. */
const LEAF = 'M0 0 C18 -16 46 -20 70 -2 C74 2 76 8 74 14 C62 2 46 -4 30 -2 C20 0 8 4 0 0 Z';
const LEAF_VEIN = 'M2 0 C22 -10 48 -10 72 10';

/** A palm tree with its base at (x, y). `size` 1 is about 150 units tall; `lean` -1 leans left. */
export function Palm({ x, y, size = 1, lean = 1, colors }: { x: number; y: number; size?: number; lean?: 1 | -1; colors: Palette }) {
  const fronds = [-28, 4, 34, 62];
  return (
    <G transform={`translate(${x} ${y}) scale(${size * lean} ${size})`}>
      <Path d="M-7 0 C-5 -52 4 -104 26 -146 L35 -143 C15 -102 7 -52 7 0 Z" fill={colors.trunk} />
      {[18, 40, 62, 84, 106, 126].map((t) => (
        <Path key={t} d={`M${-6 + t * 0.2} ${-t} l${12 - t * 0.02} ${-3}`} stroke="rgba(0,0,0,0.22)" strokeWidth={2.2} strokeLinecap="round" />
      ))}
      <G transform="translate(30 -144)">
        {fronds.map((a) => (
          <G key={`r${a}`} transform={`rotate(${a})`}>
            <Path d={LEAF} fill={a > 30 ? colors.leafDark : colors.leaf} />
            <Path d={LEAF_VEIN} stroke="rgba(0,0,0,0.18)" strokeWidth={1.4} fill="none" />
          </G>
        ))}
        {fronds.map((a) => (
          <G key={`l${a}`} transform={`scale(-1 1) rotate(${a})`}>
            <Path d={LEAF} fill={a > 30 ? colors.leafDark : colors.leaf} />
            <Path d={LEAF_VEIN} stroke="rgba(0,0,0,0.18)" strokeWidth={1.4} fill="none" />
          </G>
        ))}
        <Circle cx={-5} cy={6} r={6} fill="#6B4423" />
        <Circle cx={5} cy={8} r={6} fill="#7A4E29" />
        <Circle cx={0} cy={14} r={5.5} fill="#5E3B1F" />
      </G>
    </G>
  );
}

function Cloud({ x, y, s = 1, color }: { x: number; y: number; s?: number; color: string }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${s})`} opacity={0.9}>
      <Ellipse cx={0} cy={0} rx={22} ry={11} fill={color} />
      <Ellipse cx={18} cy={-7} rx={18} ry={13} fill={color} />
      <Ellipse cx={38} cy={1} rx={20} ry={10} fill={color} />
    </G>
  );
}

const gull = (x: number, y: number, s = 1) => `M${x} ${y} q${5 * s} ${-6 * s} ${10 * s} 0 q${5 * s} ${-6 * s} ${10 * s} 0`;

function Starfish({ x, y, r, rot = 0 }: { x: number; y: number; r: number; rot?: number }) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = ((i * 36 + rot - 90) * Math.PI) / 180;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push(`${(x + Math.cos(a) * rr).toFixed(1)},${(y + Math.sin(a) * rr).toFixed(1)}`);
  }
  return <Polygon points={pts.join(' ')} fill="#FF7A59" stroke="#E0573A" strokeWidth={1} strokeLinejoin="round" />;
}

/**
 * Fills its parent with a beach scene, anchored to the bottom so the sand always shows.
 * The scene is 400 wide and `height` tall: sky on top, sea from `height - 128`, sand along the bottom 58.
 * `shade` darkens the top so white text stays readable. `palms` and `treasure` turn the extras off.
 */
export function BeachScene({ mood = 'day', height = 300, shade = true, palms = true, leftPalm = 1, rightPalm = 0.7, treasure = true, sky = true, style }: {
  mood?: SceneMood; height?: number; shade?: boolean; palms?: boolean;
  /** Clouds and gulls; turn off where text sits low over the horizon. */
  sky?: boolean;
  /** Palm sizes (1 ≈ 150 units tall; 0 hides it), so they can stay clear of text on each screen. */
  leftPalm?: number; rightPalm?: number;
  treasure?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const c = MOODS[mood];
  const H = height;
  const seaY = H - 128;
  const sandY = H - 58;
  // The sun (or moon) sits low on the horizon, half set into the sea, clear of any text above.
  const sunX = 250;
  const sunY = seaY - 8;
  return (
    <View style={[StyleSheet.absoluteFill, style]} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox={`0 0 400 ${H}`} preserveAspectRatio="xMidYMax slice">
        <Defs>
          <LinearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.sky[0]} />
            <Stop offset="1" stopColor={c.sky[1]} />
          </LinearGradient>
          <LinearGradient id={`sea${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.sea[0]} />
            <Stop offset="1" stopColor={c.sea[1]} />
          </LinearGradient>
          <LinearGradient id={`sand${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.sand[0]} />
            <Stop offset="1" stopColor={c.sand[1]} />
          </LinearGradient>
          <RadialGradient id={`glow${id}`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={c.glow} stopOpacity={0.75} />
            <Stop offset="1" stopColor={c.glow} stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id={`shade${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000" stopOpacity={mood === 'day' ? 0.28 : 0.32} />
            <Stop offset="1" stopColor="#000" stopOpacity={0} />
          </LinearGradient>
        </Defs>

        <Rect x={0} y={0} width={400} height={seaY + 2} fill={`url(#sky${id})`} />

        {mood === 'night'
          ? [[30, 30], [80, 64], [140, 22], [190, 52], [240, 18], [350, 40], [380, 80], [110, 100], [60, 120], [210, 96]].map(([sx, sy], i) => (
            <Circle key={i} cx={sx} cy={Math.min(sy, seaY - 10)} r={i % 3 ? 1.2 : 1.8} fill="#FFFFFF" opacity={0.85} />
          ))
          : null}

        <Circle cx={sunX} cy={sunY} r={mood === 'night' ? 46 : 64} fill={`url(#glow${id})`} />
        <Circle cx={sunX} cy={sunY} r={mood === 'night' ? 18 : 26} fill={c.sun} />
        {mood === 'night' ? <Circle cx={sunX + 8} cy={sunY - 5} r={15} fill={c.sky[0]} opacity={0.9} /> : null}

        {sky && mood !== 'night' ? (
          <>
            <Cloud x={92} y={seaY - 16} s={0.6} color={c.cloud} />
            <Cloud x={318} y={seaY - 26} s={0.5} color={c.cloud} />
            {mood === 'storm' ? <Cloud x={190} y={seaY - 30} s={1.1} color={c.cloud} /> : null}
          </>
        ) : null}

        <Rect x={0} y={seaY} width={400} height={sandY - seaY + 20} fill={`url(#sea${id})`} />
        {/* sun glitter on the water */}
        {[0, 1, 2, 3].map((i) => (
          <Rect key={i} x={sunX - 22 + i * 6} y={seaY + 8 + i * 10} width={44 - i * 12} height={2.5} rx={1.2}
            fill={c.sun} opacity={0.55 - i * 0.1} />
        ))}
        {[seaY + 22, seaY + 44].map((wy, i) => (
          <Path key={wy} d={`M0 ${wy} q25 -7 50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0 t50 0`} stroke={c.foam}
            strokeOpacity={0.35 - i * 0.1} strokeWidth={2} fill="none" />
        ))}

        {sky ? (
          <>
            <Path d={gull(150, seaY + 14)} stroke={c.gull} strokeWidth={2} fill="none" strokeLinecap="round" />
            <Path d={gull(176, seaY + 6, 0.7)} stroke={c.gull} strokeWidth={1.8} fill="none" strokeLinecap="round" />
          </>
        ) : null}
        {/* breaking wave and wet sand */}
        <Path d={`M0 ${sandY - 4} C60 ${sandY - 16} 120 ${sandY + 6} 200 ${sandY - 8} S330 ${sandY + 4} 400 ${sandY - 10} L400 ${H} L0 ${H} Z`}
          fill={c.foam} opacity={0.85} />
        <Path d={`M0 ${sandY + 4} C70 ${sandY - 6} 130 ${sandY + 12} 210 ${sandY} S330 ${sandY + 10} 400 ${sandY - 2} L400 ${H} L0 ${H} Z`}
          fill={`url(#sand${id})`} />
        {/* sand speckles */}
        {[[40, 18], [96, 34], [150, 22], [230, 40], [290, 26], [350, 44], [120, 48], [320, 14]].map(([sx, sy], i) => (
          <Circle key={i} cx={sx} cy={sandY + sy} r={1.4} fill="rgba(0,0,0,0.18)" />
        ))}

        {treasure ? (
          <>
            <Starfish x={250} y={sandY + 30} r={11} rot={12} />
            {/* a shell */}
            <Path d={`M118 ${sandY + 38} q10 -18 20 0 z`} fill="#FFE7D6" stroke="#E7B9A0" strokeWidth={1} />
            {[0, 1, 2].map((i) => <Path key={i} d={`M128 ${sandY + 38} l${-6 + i * 6} -13`} stroke="#E7B9A0" strokeWidth={0.8} />)}
            {/* a half-buried gold coin, glinting */}
            <Ellipse cx={196} cy={sandY + 40} rx={10} ry={5} fill="#F2B33D" stroke="#B9801C" strokeWidth={1.2} />
            <Path d={`M196 ${sandY + 26} v8 M192 ${sandY + 30} h8`} stroke="#FFF3C4" strokeWidth={1.6} strokeLinecap="round" />
          </>
        ) : null}

        {palms ? (
          <>
            {leftPalm > 0 ? <Palm x={24} y={H - 6} size={leftPalm} colors={c} /> : null}
            {rightPalm > 0 ? <Palm x={382} y={H - 4} size={rightPalm} lean={-1} colors={c} /> : null}
          </>
        ) : null}

        {shade ? <Rect x={0} y={0} width={400} height={H * 0.55} fill={`url(#shade${id})`} /> : null}
      </Svg>
    </View>
  );
}

/** A small palm-and-wave corner decoration for cards. */
export function PalmCorner({ mood = 'sunset', opacity = 0.35 }: { mood?: SceneMood; opacity?: number }) {
  const c = MOODS[mood];
  return (
    <View style={[StyleSheet.absoluteFill, { opacity }]} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox="0 0 400 160" preserveAspectRatio="xMaxYMax slice">
        <Path d="M250 148 q20 -8 40 0 t40 0 t40 0 t40 0" stroke="#FFFFFF" strokeOpacity={0.5} strokeWidth={2} fill="none" />
        <Path d="M230 160 C280 146 330 152 400 140 L400 160 Z" fill="rgba(255,240,210,0.5)" />
        <Palm x={372} y={158} size={0.82} lean={-1} colors={{ ...c, trunk: 'rgba(0,0,0,0.55)', leaf: 'rgba(0,0,0,0.55)', leafDark: 'rgba(0,0,0,0.55)' }} />
      </Svg>
    </View>
  );
}

/** A rounded picture of the beach, for empty states and welcome screens. Children sit on top, centered. */
export function SceneBanner({ mood = 'day', height = 160, children, style, leftPalm = 0.62, rightPalm = 0.5 }: {
  mood?: SceneMood; height?: number; children?: React.ReactNode; style?: StyleProp<ViewStyle>; leftPalm?: number; rightPalm?: number;
}) {
  return (
    <View style={[{ height, borderRadius: 20, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, style]}>
      <BeachScene mood={mood} height={260} shade={false} leftPalm={leftPalm} rightPalm={rightPalm} />
      {children}
    </View>
  );
}
