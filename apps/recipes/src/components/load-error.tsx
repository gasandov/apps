import { View } from 'react-native';

import { PAGE_PADDING_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';

/** Web only: what failed to load stays failed until the page loads again. */
function LoadError({ title }: Readonly<{ title: string }>) {
  return (
    <View
      role="alert"
      className={`flex-1 items-center justify-center gap-4 bg-background py-6 ${PAGE_PADDING_CLASS}`}
    >
      <Heading size="xl" className="text-center">
        {title}
      </Heading>
      <Text className="max-w-sm text-center text-muted-foreground">{es.loadError.message}</Text>
      <Button className="min-h-11" onPress={() => window.location.reload()}>
        <ButtonText>{es.loadError.reload}</ButtonText>
      </Button>
    </View>
  );
}

/** In the place of a screen that can't open. The tabs still work. */
export const ScreenError = () => <LoadError title={es.loadError.screenTitle} />;

/** In the place of everything. */
export const AppError = () => <LoadError title={es.loadError.appTitle} />;
