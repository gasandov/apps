import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import {
  type HostInstance,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  useWindowDimensions,
  View,
} from 'react-native';

import { DialogBackdrop } from '@/components/dialog-backdrop';
import { Icon } from '@/components/icon';
import { Button } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { VStack } from '@/components/ui/vstack';
import { useFontScale } from '@/hooks/use-font-scale';
import { focusOn } from '@/lib/focus-on';

type Placement = 'center' | 'bottom';

/** Below this height, at normal text size, a fixed footer would leave no room for the body. */
const MIN_HEIGHT_FOR_FIXED_FOOTER = 400;

type AppDialogProps = Readonly<{
  visible: boolean;
  title: string;
  /** Escape, Android's back button and the X. */
  onRequestClose: () => void;
  /** The dialog is on screen. */
  onShow?: () => void;
  /** It is off the screen: its fade ended, except on Android, which doesn't say when. */
  onClosed?: () => void;
  /** A tap outside the card. Leave it out to ignore those taps. */
  onBackdropPress?: () => void;
  /** `bottom` is at the bottom on phones and centered from `md` up. */
  placement?: Placement;
  /** `alertdialog` for a question that interrupts the user. */
  role?: 'dialog' | 'alertdialog';
  /** For dialogs with steps: a new value scrolls to the top and moves the focus to the title. */
  step?: string;
  /** Shows an X button with this label. */
  closeLabel?: string;
  /** Buttons before and after the title. */
  headerStart?: ReactNode;
  headerEnd?: ReactNode;
  /** The scrolling part. */
  children: ReactNode;
  /**
   * Stays in view below the scrolling part. On very short screens it scrolls too, and moving there
   * mounts it again: keep what the user types outside it.
   */
  footer?: ReactNode;
  /**
   * Drawn above the card, for something that must never be covered. Dialogs opened inside this
   * one draw their own copy, because each covers what is below. Unmounts as soon as `visible` is
   * false, before the closing animation ends.
   */
  overlay?: ReactNode;
  /** For the card, e.g. its width and padding. */
  className?: string;
  /** The space around the card; replaces the default. */
  frameClassName?: string;
}>;

const PLACEMENTS: Readonly<
  Record<Placement, Readonly<{ safeArea: string; position: string; frame: string; card: string }>>
> = {
  center: { safeArea: 'p-safe', position: 'justify-center', frame: 'p-6', card: '' },
  bottom: {
    // The card reaches the bottom edge, so it keeps its own content above the safe area.
    safeArea: 'px-safe pt-safe md:pb-safe',
    position: 'justify-end md:justify-center',
    frame: 'pt-6 md:p-6',
    card: 'rounded-b-none pb-safe-or-6 md:rounded-b-lg md:pb-6',
  },
};

/** The overlay of the dialog around this one, if any. */
const OverlayContext = createContext<ReactNode>(null);

/** A window over the app: a card with a title, a body that scrolls when it doesn't fit, and a footer. */
export function AppDialog({
  visible,
  title,
  onRequestClose,
  onShow,
  onClosed,
  onBackdropPress,
  placement = 'center',
  role = 'dialog',
  step,
  closeLabel,
  headerStart,
  headerEnd,
  children,
  footer,
  overlay,
  className = '',
  frameClassName,
}: AppDialogProps) {
  const outerOverlay = use(OverlayContext);
  const topOverlay = overlay ?? outerOverlay;
  const heading = useRef<HostInstance>(null);
  const body = useRef<ScrollViewInstance>(null);
  // Counts openings, so the focus moves once the dialog is on screen. Earlier, the dialog below
  // still holds the focus, and web would take the title for the button to go back to on closing.
  const [openings, setOpenings] = useState(0);

  useEffect(() => {
    body.current?.scrollTo({ y: 0, animated: false });
    focusOn(heading.current);
  }, [openings, step]);

  const wasVisible = useRef(visible);
  const tellClosed = useEffectEvent(() => onClosed?.());
  useEffect(() => {
    if (Platform.OS === 'android' && wasVisible.current && !visible) {
      tellClosed(); // Its Modal has no `onDismiss`.
    }
    wasVisible.current = visible;
  }, [visible]);

  const { height } = useWindowDimensions();
  const fontScale = useFontScale();
  const fixedFooter = height / fontScale >= MIN_HEIGHT_FOR_FIXED_FOOTER;
  const styles = PLACEMENTS[placement];
  // The dialog is still drawn while it fades out, and nothing in it may answer by then.
  const requestClose = () => {
    if (visible) onRequestClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onShow={() => {
        setOpenings((count) => count + 1);
        onShow?.();
      }}
      onDismiss={onClosed}
      onRequestClose={requestClose}
    >
      <OverlayContext value={topOverlay}>
        <DialogBackdrop onPress={visible ? onBackdropPress : undefined} />
        <KeyboardAvoidingView className="flex-1" behavior="padding" pointerEvents="box-none">
          <View className={`flex-1 ${styles.safeArea}`} pointerEvents="box-none">
            <View
              className={`flex-1 items-center ${styles.position} ${frameClassName ?? styles.frame}`}
              pointerEvents={visible ? 'box-none' : 'none'}
              // Web: the focused button would still take Enter and Space. React Native has no `inert`.
              {...(Platform.OS === 'web' ? { inert: !visible } : null)}
            >
              <VStack
                space="md"
                className={`max-h-full w-full max-w-lg rounded-lg bg-background p-6 ${className} ${styles.card}`}
                role={role}
                aria-modal
                aria-label={title}
              >
                {/* Only the body shrinks when the card is taller than the screen. */}
                <HStack className="shrink-0 items-center gap-2">
                  {headerStart}
                  <Heading
                    ref={heading}
                    size="lg"
                    className="flex-1 web:outline-none"
                    tabIndex={-1}
                  >
                    {title}
                  </Heading>
                  {headerEnd}
                  {closeLabel === undefined ? null : (
                    <Button
                      variant="ghost"
                      size="icon"
                      // Pixels, so large text keeps room for the title. The margin lines up the icon.
                      className="-mr-3 min-h-[48px] min-w-[48px]"
                      aria-label={closeLabel}
                      onPress={requestClose}
                    >
                      <Icon name="xmark" size={20} colorClassName="accent-foreground" />
                    </Button>
                  )}
                </HStack>
                {/* The margin and padding cancel out: they leave room for focus rings at the edges. */}
                <ScrollView
                  ref={body}
                  className="-m-1 grow-0"
                  contentContainerClassName="gap-3 p-1"
                  keyboardShouldPersistTaps="handled"
                >
                  {children}
                  {fixedFooter ? null : footer}
                </ScrollView>
                {fixedFooter && footer ? <View className="shrink-0">{footer}</View> : null}
              </VStack>
            </View>
          </View>
        </KeyboardAvoidingView>
        {visible ? topOverlay : null}
      </OverlayContext>
    </Modal>
  );
}
