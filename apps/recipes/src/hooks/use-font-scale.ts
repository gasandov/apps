import { useWindowDimensions } from 'react-native';

/** How much larger than normal the person wants the text. */
export const useFontScale = () => useWindowDimensions().fontScale;
