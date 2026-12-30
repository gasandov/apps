import { Link } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, ButtonText } from '@/components/ui/button';
import { usePreviousPhotos } from '@/hooks/use-shown-photo';
import { useToday } from '@/hooks/use-today';
import { es } from '@/i18n/es';

type PreviousPhotosLinkProps = Readonly<{ recipeId: string; className: string }>;

/** Opens the photos that a recipe had, if there are any to recover. */
export function PreviousPhotosLink({ recipeId, className }: PreviousPhotosLinkProps) {
  const count = usePreviousPhotos(recipeId, useToday()).length;
  return count === 0 ? null : (
    <View className={className}>
      <Link href={{ pathname: '/recipes/photos/[id]', params: { id: recipeId } }} asChild>
        <Button variant="link" className="min-h-12 shrink self-start px-0">
          <Icon name="clock" outline size={16} colorClassName="accent-muted-foreground" />
          <ButtonText className="shrink">{es.previousPhotos.link(count)}</ButtonText>
        </Button>
      </Link>
    </View>
  );
}
