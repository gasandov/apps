import {
  launchCameraAsync,
  launchImageLibraryAsync,
  requestCameraPermissionsAsync,
  type ImagePickerOptions,
} from 'expo-image-picker';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { FieldError } from '@/components/recipes/form-field';
import { RecipePhoto } from '@/components/recipes/recipe-photo';
import { Button, ButtonText } from '@/components/ui/button';
import { ThemedIonicons } from '@/components/themed-icon';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';

type PhotoPickerProps = Readonly<{
  /** The photo to show, or '' for none. */
  uri: string;
  onChange: (uri: string) => void;
}>;

// Full quality: the photo is compressed once, when it is kept (see keepPhoto).
const PICKER_OPTIONS: ImagePickerOptions = { mediaTypes: 'images', quality: 1 };

// On web the file chooser already offers the camera on phones, and desktops
// have none, so a separate take-photo button would do the same thing.
const CAN_TAKE_PHOTO = Platform.OS !== 'web';

/** The recipe form's photo: preview, take or choose a photo, or remove it. */
export function PhotoPicker({ uri, onChange }: PhotoPickerProps) {
  const [pickerError, setPickerError] = useState<string | undefined>();
  const form = es.recipeForm;
  const hasPhoto = uri !== '';

  async function pick(launch: typeof launchImageLibraryAsync) {
    setPickerError(undefined);
    try {
      const result = await launch(PICKER_OPTIONS);
      const asset = result.canceled ? undefined : result.assets[0];
      if (asset !== undefined) {
        onChange(asset.uri);
      }
    } catch {
      setPickerError(form.photoFailed);
    }
  }

  async function takePhoto() {
    setPickerError(undefined);
    try {
      const permission = await requestCameraPermissionsAsync();
      if (permission.granted) {
        await pick(launchCameraAsync);
      } else {
        setPickerError(form.cameraDenied);
      }
    } catch {
      setPickerError(form.photoFailed);
    }
  }

  return (
    <VStack space="md" className="overflow-hidden rounded-xl border border-border bg-card">
      <Heading size="lg" className="px-4 pt-4">
        {form.photo}
      </Heading>
      {hasPhoto ? (
        <RecipePhoto uri={uri} label={form.photoPreview} />
      ) : (
        <View className="mx-4 aspect-[4/3] items-center justify-center rounded-lg border border-dashed border-border bg-muted">
          <ThemedIonicons
            name="camera-outline"
            size={40}
            colorClassName="accent-muted-foreground"
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        </View>
      )}
      <HStack space="md" className="flex-wrap justify-end px-4 pb-4">
        {CAN_TAKE_PHOTO ? (
          <Button variant="outline" className="min-h-11" onPress={() => void takePhoto()}>
            <ButtonText>{form.takePhoto}</ButtonText>
          </Button>
        ) : null}
        <Button
          variant="outline"
          className="min-h-11"
          onPress={() => void pick(launchImageLibraryAsync)}
        >
          <ButtonText>{hasPhoto ? form.changePhoto : form.choosePhoto}</ButtonText>
        </Button>
        {hasPhoto ? (
          <Button
            variant="ghost"
            className="min-h-11"
            onPress={() => {
              setPickerError(undefined);
              onChange('');
            }}
          >
            <ButtonText>{form.removePhoto}</ButtonText>
          </Button>
        ) : null}
      </HStack>
      {pickerError === undefined ? null : (
        <View className="px-4 pb-4">
          <FieldError message={pickerError} />
        </View>
      )}
    </VStack>
  );
}
