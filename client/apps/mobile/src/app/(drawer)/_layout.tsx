import { useSelector } from "@legendapp/state/react";
import { Drawer } from "expo-router/drawer";
import { Pressable, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";

import { ThreadDrawerContent } from "@/components/chat/ThreadDrawerContent";
import {
  EXPANDED_DRAWER_BREAKPOINT,
  IpadSplitLayoutProvider,
  useIpadSplitLayout,
} from "@/components/chat/ipad-split-layout";
import { Icon, type AppIconName } from "@/components/ui/icon";
import { useTheme } from "@/hooks/use-theme";
import { useI18n } from "@/i18n/use-i18n";
import { hapticMediumImpact } from "@/lib/haptics";
import { backendMode$ } from "@/state/backend-store";

const COMPACT_DRAWER_WIDTH = 320;
const COLLAPSED_DRAWER_WIDTH = 52;

export default function DrawerLayout() {
  return (
    <IpadSplitLayoutProvider>
      <DrawerLayoutContent />
    </IpadSplitLayoutProvider>
  );
}

function DrawerLayoutContent() {
  const { width } = useWindowDimensions();
  const theme = useTheme();
  const { t } = useI18n();
  const { beginSidebarResize, isSidebarVisible, resizeSidebar, setSidebarVisible, sidebarWidth } =
    useIpadSplitLayout();
  const backendMode = useSelector(() => backendMode$.get());
  const usesExpandedDrawer = width >= EXPANDED_DRAWER_BREAKPOINT;
  const showsExpandedDrawer = usesExpandedDrawer && isSidebarVisible;
  const showsCollapsedRail = usesExpandedDrawer && !isSidebarVisible;

  function expandSidebar() {
    setSidebarVisible(true);
    hapticMediumImpact();
  }

  return (
    <Drawer
      drawerContent={(props) =>
        showsExpandedDrawer || !usesExpandedDrawer ? (
          <ThreadDrawerContent
            backendMode={backendMode}
            isPermanent={showsExpandedDrawer}
            showResizeHandle={showsExpandedDrawer}
            onSidebarResize={resizeSidebar}
            onSidebarResizeStart={beginSidebarResize}
            {...props}
          />
        ) : showsCollapsedRail ? (
          <CollapsedThreadSidebarRail onExpand={expandSidebar} />
        ) : null
      }
      screenOptions={{
        drawerType: usesExpandedDrawer ? "permanent" : "front",
        headerShown: false,
        swipeEnabled: false,
        sceneStyle: {
          backgroundColor: theme.background,
        },
        drawerStyle: {
          backgroundColor: theme.backgroundElement,
          borderRightColor: theme.overlayBorder,
          borderRightWidth: usesExpandedDrawer ? 1 : 0,
          overflow: showsExpandedDrawer ? "visible" : "hidden",
          width: usesExpandedDrawer
            ? showsExpandedDrawer
              ? sidebarWidth
              : COLLAPSED_DRAWER_WIDTH
            : COMPACT_DRAWER_WIDTH,
        },
        overlayColor: usesExpandedDrawer ? "transparent" : "rgba(0, 0, 0, 0.28)",
      }}
    >
      <Drawer.Screen
        name="index"
        options={{
          drawerLabel: t("settings.session"),
          title: "deepseek遥控器",
        }}
      />
      {__DEV__ ? (
        <Drawer.Screen
          name="preview"
          options={{
            drawerItemStyle: { display: "none" },
            title: "聊天预览",
          }}
        />
      ) : null}
    </Drawer>
  );
}

function CollapsedThreadSidebarRail({ onExpand }: { onExpand: () => void }) {
  const styles = useDrawerLayoutStyles();
  const { t } = useI18n();

  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.collapsedRail}>
      <View style={styles.collapsedRailTop}>
        <CollapsedRailButton icon="sidebarShow" label={t("drawer.showConversations")} onPress={onExpand} />
        <CollapsedRailButton icon="search" label={t("drawer.openSearch")} onPress={onExpand} />
        <CollapsedRailButton icon="newChat" label={t("drawer.newChat")} onPress={onExpand} />
      </View>
      <CollapsedRailButton icon="settings" label={t("drawer.openSettings")} onPress={onExpand} />
    </SafeAreaView>
  );
}

function CollapsedRailButton({
  icon,
  label,
  onPress,
}: {
  icon: AppIconName;
  label: string;
  onPress: () => void;
}) {
  const styles = useDrawerLayoutStyles();
  const theme = useTheme();

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.collapsedRailButton, pressed && styles.pressed]}
    >
      <Icon name={icon} size={17} tintColor={theme.textSecondary} />
    </Pressable>
  );
}

function useDrawerLayoutStyles() {
  const theme = useTheme();

  return StyleSheet.create({
  collapsedRail: {
    alignItems: "center",
    backgroundColor: theme.backgroundElement,
    flex: 1,
    justifyContent: "space-between",
    paddingBottom: 10,
    paddingTop: 10,
    width: COLLAPSED_DRAWER_WIDTH,
  },
  collapsedRailButton: {
    alignItems: "center",
    borderRadius: 9,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  collapsedRailTop: {
    gap: 8,
  },
  pressed: {
    backgroundColor: theme.overlaySoft,
    opacity: 0.72,
  },
  });
}
