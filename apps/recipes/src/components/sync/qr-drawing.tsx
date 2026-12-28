import Svg, { Path } from 'react-native-svg';
import { withUniwind } from 'uniwind';

import { qrOf } from '@/lib/sync/qr';

const ThemedSvg = withUniwind(Svg);

/** The QR of a text, as large as the space it gets, with its quiet zone. */
export function QrDrawing({ text }: Readonly<{ text: string }>) {
  const { path, size } = qrOf(text);
  return (
    <ThemedSvg
      width="100%"
      height="100%"
      viewBox={`0 0 ${size} ${size}`}
      colorClassName="accent-qr-foreground"
    >
      <Path d={path} fill="currentColor" />
    </ThemedSvg>
  );
}
