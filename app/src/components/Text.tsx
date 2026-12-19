// Tidecut's text: the rounded Nunito typeface at the right weight. Use this in place of
// react-native's Text (same props); fontWeight in a style picks the matching Nunito file.

import { forwardRef, type ComponentRef } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextInputProps, type TextProps, type TextStyle } from 'react-native';

export const FONTS = {
  regular: 'Nunito_400Regular',
  medium: 'Nunito_500Medium',
  semibold: 'Nunito_600SemiBold',
  bold: 'Nunito_700Bold',
  extrabold: 'Nunito_800ExtraBold',
  black: 'Nunito_900Black',
  italic: 'Nunito_400Regular_Italic',
  /** Tall condensed capitals for big numbers and titles (Bebas Neue). */
  display: 'BebasNeue_400Regular',
};

/** The Nunito file for a weight, e.g. '700' or 'bold' -> Nunito_700Bold. */
export function fontFor(weight: TextStyle['fontWeight'], italic = false): string {
  if (italic) return FONTS.italic;
  const w = weight === 'bold' ? 700 : weight === 'normal' || weight === undefined ? 400 : Number(weight);
  if (w >= 900) return FONTS.black;
  if (w >= 800) return FONTS.extrabold;
  if (w >= 700) return FONTS.bold;
  if (w >= 600) return FONTS.semibold;
  if (w >= 500) return FONTS.medium;
  return FONTS.regular;
}

function withFont(style: TextProps['style']): TextStyle {
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  if (flat.fontFamily) return flat;
  const { fontWeight, fontStyle, ...rest } = flat;
  return { ...rest, fontFamily: fontFor(fontWeight, fontStyle === 'italic') };
}

export const Text = forwardRef<ComponentRef<typeof RNText>, TextProps>(function Text({ style, ...props }, ref) {
  return <RNText ref={ref} {...props} style={withFont(style)} />;
});

export const TextInput = forwardRef<ComponentRef<typeof RNTextInput>, TextInputProps>(function TextInput({ style, ...props }, ref) {
  return <RNTextInput ref={ref} {...props} style={withFont(style as TextProps['style'])} />;
});
