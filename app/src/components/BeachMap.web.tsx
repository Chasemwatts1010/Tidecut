// react-native-maps has no web version; a plain list keeps the web preview usable.

import { Pressable, ScrollView } from 'react-native';
import { Text } from './Text';

import type { BeachMapProps } from './BeachMap';
import { usePalette } from './ui';

export type { BeachMapProps } from './BeachMap';

export function BeachMap({ beaches, savedIds, selectedId, onSelect }: BeachMapProps) {
  const p = usePalette();
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingTop: 80, gap: 8 }}>
      <Text style={{ color: p.muted }}>The map is available in the iPhone app. Pick a beach, or search on the Beaches tab to add one:</Text>
      {beaches.map((b) => (
        <Pressable key={b.id} onPress={() => onSelect(b.id)}
          style={{ padding: 12, borderRadius: 10, backgroundColor: selectedId === b.id ? p.tideFill : p.card }}>
          <Text style={{ color: p.text }}>{savedIds.includes(b.id) ? '★ ' : ''}{b.name}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
