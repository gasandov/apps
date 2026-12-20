import { SafeAreaView as BaseSafeAreaView } from 'react-native-safe-area-context';
import { withUniwind } from 'uniwind';

/**
 * The safe-area-context SafeAreaView with `className` support. Uniwind styles
 * only React Native's own components, so on iOS and Android the plain one
 * drops classes like `bg-background` (on web they happen to pass through).
 */
export const SafeAreaView = withUniwind(BaseSafeAreaView);
