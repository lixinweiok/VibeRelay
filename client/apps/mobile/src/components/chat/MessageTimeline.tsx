import type { ChatMessage } from "deepseek-remote/api-schema";
import {
  type LegendListRef,
  type LegendListRenderItemProps,
  type MaintainScrollAtEndOptions,
  type MaintainVisibleContentPositionConfig,
} from "@legendapp/list/react-native";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useI18n } from "@/i18n/use-i18n";
import { hapticSelection } from "@/lib/haptics";

import { MessageBubble } from "./MessageBubble";
import { messageItemType, messageKeyExtractor } from "./timeline-message-items";
import type { WorkspaceMarkdownPreviewTarget } from "./workspace-preview/markdown-target";
import { RunningFooter } from "./RunningFooter";

export { implementablePlanId } from "./plan-progress";

const MESSAGE_ESTIMATED_ITEM_SIZE = 48;
const MAINTAIN_SCROLL_AT_END: MaintainScrollAtEndOptions = {
  animated: false,
  on: {
    dataChange: true,
    itemLayout: true,
    layout: true,
  },
};
const MAINTAIN_VISIBLE_CONTENT_POSITION: MaintainVisibleContentPositionConfig<ChatMessage> = {
  // data: true keeps older messages anchored when history pages are prepended
  // at the start of the conversation.
  data: true,
  size: true,
};
const MAINTAIN_SCROLL_AT_END_THRESHOLD = 0.1;
const SCROLL_TO_BOTTOM_BUTTON_OFFSET = Spacing.three;
const TIMELINE_LOADING_ENTER = FadeIn.duration(140).easing(Easing.out(Easing.cubic));
const TIMELINE_LOADING_EXIT = FadeOut.duration(120).easing(Easing.out(Easing.cubic));
const TIMELINE_CONTENT_SETTLE_OFFSET = 10;

export function MessageTimeline({
  bottomAccessoryHeight = 0,
  isLoading,
  isLoadingEarlier = false,
  isRunning,
  keyboardLayoutFrozen = false,
  messages,
  onKeyboardDismissRequest,
  onLinkPress,
  onLoadEarlier,
  onMessageCopied,
  onMessageRewind,
  onOpenMarkdownAttachment,
  threadId,
}: {
  bottomAccessoryHeight?: number;
  isLoading?: boolean;
  isLoadingEarlier?: boolean;
  isRunning: boolean;
  keyboardLayoutFrozen?: boolean;
  messages: ChatMessage[];
  onKeyboardDismissRequest?: () => void;
  onLinkPress?: (url: string) => void;
  onLoadEarlier?: () => void;
  onMessageCopied?: () => void;
  onMessageRewind?: (message: ChatMessage) => void;
  onOpenMarkdownAttachment?: (target: WorkspaceMarkdownPreviewTarget) => void;
  threadId?: string;
}) {
  const listRef = useRef<LegendListRef | null>(null);
  const { bottom } = useSafeAreaInsets();
  const { t } = useI18n();
  const theme = useTheme();
  const rows = messages;
  const timelineKey = threadId ?? "no-thread";
  const [settledTimelineKey, setSettledTimelineKey] = useState<string | undefined>(undefined);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const isNearBottomRef = useRef(true);
  const cancelNearEndListenerRef = useRef<(() => void) | undefined>(undefined);
  const extraContentPadding = useSharedValue(0);
  const contentRevealProgress = useSharedValue(0);
  const hasRows = rows.length > 0;
  const isTimelineReady = !hasRows || settledTimelineKey === timelineKey;
  const showLoadingConversation = isLoading || (hasRows && !isTimelineReady);
  const timelineContentStyle = useAnimatedStyle(() => ({
    opacity: contentRevealProgress.value,
    transform: [{ translateY: TIMELINE_CONTENT_SETTLE_OFFSET * (1 - contentRevealProgress.value) }],
  }));

  useEffect(() => {
    extraContentPadding.value = withTiming(Math.max(0, bottomAccessoryHeight), {
      duration: 140,
      easing: Easing.out(Easing.cubic),
    });
  }, [bottomAccessoryHeight, extraContentPadding]);

  useEffect(() => {
    setSettledTimelineKey(undefined);
  }, [timelineKey]);

  useEffect(() => {
    if (isLoading || !hasRows) {
      return;
    }
    let didCancel = false;
    let settleFrame: number | undefined;
    const layoutFrame = requestAnimationFrame(() => {
      settleFrame = requestAnimationFrame(() => {
        if (!didCancel) {
          setSettledTimelineKey(timelineKey);
        }
      });
    });
    return () => {
      didCancel = true;
      cancelAnimationFrame(layoutFrame);
      if (settleFrame !== undefined) {
        cancelAnimationFrame(settleFrame);
      }
    };
  }, [hasRows, isLoading, timelineKey]);

  useEffect(() => {
    contentRevealProgress.value = withTiming(showLoadingConversation ? 0 : 1, {
      duration: showLoadingConversation ? 120 : 260,
      easing: Easing.out(Easing.cubic),
    });
  }, [contentRevealProgress, showLoadingConversation]);

  // 每次进入会话（timeline 就绪）时都定位到最新消息，避免停留在上次阅读位置。
  useEffect(() => {
    if (!isTimelineReady) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      void listRef.current?.scrollToEnd({ animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [isTimelineReady, timelineKey]);

  const renderMessage = useCallback(
    ({ item }: LegendListRenderItemProps<ChatMessage>) => (
      <MessageBubble
        message={item}
        onLinkPress={onLinkPress}
        onMessageCopied={onMessageCopied}
        onMessageRewind={onMessageRewind}
        onOpenMarkdownAttachment={onOpenMarkdownAttachment}
      />
    ),
    [onLinkPress, onMessageCopied, onMessageRewind, onOpenMarkdownAttachment],
  );
  const handleTimelineLoad = useCallback(() => {
    requestAnimationFrame(() => {
      setSettledTimelineKey(timelineKey);
    });
    const list = listRef.current;
    if (!list || cancelNearEndListenerRef.current) {
      return;
    }
    cancelNearEndListenerRef.current = list.getState().listen("isNearEnd", (value) => {
      isNearBottomRef.current = value;
      setIsNearBottom(value);
    });
  }, [timelineKey]);

  useEffect(
    () => () => {
      cancelNearEndListenerRef.current?.();
      cancelNearEndListenerRef.current = undefined;
    },
    [timelineKey],
  );

  const scrollToBottom = useCallback(() => {
    hapticSelection();
    isNearBottomRef.current = true;
    setIsNearBottom(true);
    void listRef.current?.scrollToEnd({ animated: true });
  }, []);

  const handleLoadEarlier = useCallback(() => {
    onLoadEarlier?.();
  }, [onLoadEarlier]);

  return (
    <View onTouchStart={onKeyboardDismissRequest} style={styles.transitionHost}>
      {!isLoading ? (
        rows.length === 0 && !isRunning ? (
          <Animated.View style={[styles.transitionScene, timelineContentStyle]}>
                <View style={styles.empty}>
                  <ThemedText type="small" themeColor="textSecondary" style={styles.emptyText}>
                    {t("timeline.empty")}
                  </ThemedText>
                </View>
          </Animated.View>
        ) : (
          <Animated.View style={[styles.transitionScene, timelineContentStyle]}>
            <KeyboardAwareLegendList
              key={timelineKey}
              ref={listRef}
              alignItemsAtEnd
              automaticallyAdjustContentInsets={false}
              contentInsetAdjustmentBehavior="never"
              contentInsetEndAdjustment={extraContentPadding}
              data={rows}
              estimatedItemSize={MESSAGE_ESTIMATED_ITEM_SIZE}
              freeze={keyboardLayoutFrozen}
              getItemType={messageItemType}
              initialScrollAtEnd
              keyExtractor={messageKeyExtractor}
              renderItem={renderMessage}
              contentContainerStyle={styles.content}
              keyboardDismissMode="interactive"
              keyboardLiftBehavior="whenAtEnd"
              keyboardOffset={bottom - 24}
              keyboardShouldPersistTaps="handled"
              maintainScrollAtEnd={MAINTAIN_SCROLL_AT_END}
              maintainScrollAtEndThreshold={MAINTAIN_SCROLL_AT_END_THRESHOLD}
              maintainVisibleContentPosition={MAINTAIN_VISIBLE_CONTENT_POSITION}
              onLoad={handleTimelineLoad}
              onStartReached={onLoadEarlier ? handleLoadEarlier : undefined}
              onStartReachedThreshold={0.25}
              recycleItems
              ListHeaderComponent={
                isLoadingEarlier ? (
                  <View style={styles.loadingEarlier}>
                    <ActivityIndicator size="small" color={theme.textSecondary} />
                    <ThemedText type="small" themeColor="textSecondary">
                      {t("timeline.loadingEarlier")}
                    </ThemedText>
                  </View>
                ) : null
              }
              scrollEventThrottle={48}
              showsVerticalScrollIndicator={false}
              style={styles.list}
              ListFooterComponent={
                isRunning ? <RunningFooter /> : <View style={styles.listEndPad} />
              }
            />
          </Animated.View>
        )
      ) : null}
      {showLoadingConversation ? (
        <Animated.View
          key={`loading-${timelineKey}`}
          entering={TIMELINE_LOADING_ENTER}
          exiting={TIMELINE_LOADING_EXIT}
          style={styles.transitionScene}
        >
          <LoadingConversation />
        </Animated.View>
      ) : null}
      {hasRows && !isNearBottom ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="滚动到聊天底部"
          hitSlop={8}
          onPress={scrollToBottom}
          style={({ pressed }) => [styles.scrollToBottomButton, pressed && styles.pressed]}
        >
          <Icon name="down" size={18} tintColor="#FFFFFF" />
        </Pressable>
      ) : null}
    </View>
  );
}

function LoadingConversation() {
  const theme = useTheme();

  return (
    <View style={styles.empty} accessibilityRole="progressbar">
      <ActivityIndicator color={theme.textSecondary} />
      <ThemedText type="small" themeColor="textSecondary" style={styles.emptyText}>
        Loading conversation…
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.two,
  },
  empty: {
    alignItems: "center",
    flex: 1,
    gap: Spacing.two,
    justifyContent: "center",
    padding: Spacing.four,
  },
  emptyText: {
    maxWidth: 260,
    textAlign: "center",
  },
  list: {
    flex: 1,
  },
  listEndPad: {
    height: Spacing.two,
  },
  loadingEarlier: {
    alignItems: "center",
    flexDirection: "row",
    gap: Spacing.two,
    justifyContent: "center",
    paddingVertical: Spacing.two,
  },
  transitionHost: {
    flex: 1,
    overflow: "hidden",
  },
  transitionScene: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  scrollToBottomButton: {
    alignItems: "center",
    backgroundColor: "rgba(47, 102, 189, 0.92)",
    borderRadius: 20,
    bottom: SCROLL_TO_BOTTOM_BUTTON_OFFSET,
    height: 40,
    justifyContent: "center",
    position: "absolute",
    right: SCROLL_TO_BOTTOM_BUTTON_OFFSET,
    width: 40,
  },
  pressed: {
    opacity: 0.7,
  },
});
