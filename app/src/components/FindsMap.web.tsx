// react-native-maps has no web version; show a simple placeholder in the web preview.

import { View } from 'react-native';
import { Text } from './Text';

import type { FindsMapProps } from './FindsMap';
import { usePalette } from './ui';

export type { FindsMapProps } from './FindsMap';

export function FindsMap({ finds }: FindsMapProps) {
  const p = usePalette();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: p.tideFill }}>
      <Text style={{ color: p.muted, textAlign: 'center' }}>
        Map of {finds.length} pin{finds.length === 1 ? '' : 's'} (shown in the iPhone app)
      </Text>
    </View>
  );
}
