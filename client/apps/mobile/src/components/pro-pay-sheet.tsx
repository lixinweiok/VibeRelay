import { useSelector } from "@legendapp/state/react";
import { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useTheme } from "@/hooks/use-theme";
import { useI18n } from "@/i18n/use-i18n";
import { hapticSelection, hapticSuccess, hapticWarning } from "@/lib/haptics";
import {
  activateLicenseWithCode,
  closeProPaySheet,
  formatLicenseExpiry,
  isProEntitlement,
  LICENSE_STORE_URL,
  licenseState$,
  proPaySheet$,
  runProPaySuccessCallback,
} from "@/lib/license-store";

const benefitIcons = ["controls", "send", "workspace"] as const;

export function ProPaySheet() {
  const { t } = useI18n();
  const theme = useTheme();
  const visible = useSelector(() => proPaySheet$.visible.get());
  const title = useSelector(() => proPaySheet$.title.get());
  const message = useSelector(() => proPaySheet$.message.get());
  const sheetStep = useSelector(() => proPaySheet$.step.get());
  const activating = useSelector(() => licenseState$.loading.get());
  const error = useSelector(() => licenseState$.error.get());
  const entitlement = useSelector(() => licenseState$.entitlement.get());
  const proActive = isProEntitlement(entitlement);
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"overview" | "activate">("overview");

  function openActivateStep() {
    hapticSelection();
    setStep("activate");
  }

  function handleClose() {
    setStep("overview");
    setCode("");
    closeProPaySheet();
  }

  async function handleActivate() {
    const trimmed = code.trim();
    if (!trimmed) {
      hapticWarning();
      Alert.alert(t("pro.enterCodeHint"));
      return;
    }
    if (activating) {
      return;
    }
    hapticSelection();
    const result = await activateLicenseWithCode(trimmed);
    if (result.ok) {
      hapticSuccess();
      Alert.alert(t("pro.activated"));
      handleClose();
      runProPaySuccessCallback();
    } else {
      hapticWarning();
      Alert.alert(t("pro.activateFailed"), result.error);
    }
  }

  function handleBuyCard() {
    hapticSelection();
    if (Platform.OS === "android") {
      Linking.openURL(LICENSE_STORE_URL).catch(() => {
        Alert.alert(t("pro.buyCard"), t("pro.buyCardSoon"));
      });
      return;
    }
    // iOS：走苹果内购通道（未接入时保留占位提示），避免引导外部购买被审核拒绝。
    Alert.alert(t("pro.buyCard"), t("pro.buyCardSoon"));
  }

  const benefits = [t("pro.benefitRemote"), t("pro.benefitBots"), t("pro.benefitDevices")];
  const stepToShow = visible ? (sheetStep === "activate" ? "activate" : step) : step;

  return (
    <Modal
      animationType="slide"
      onRequestClose={handleClose}
      presentationStyle="fullScreen"
      visible={visible}
    >
      <SafeAreaView
        edges={["top", "bottom", "left", "right"]}
        style={[styles.safeArea, { backgroundColor: theme.background }]}
      >
        <View style={[styles.header, { borderBottomColor: theme.backgroundSelected }]}>
          <View style={styles.headerTitleGroup}>
            <ThemedText type="default" style={styles.headerTitle}>
              {stepToShow === "activate" ? t("pro.activateCard") : title}
            </ThemedText>
            {stepToShow === "overview" && message ? (
              <ThemedText type="small" themeColor="textSecondary" style={styles.headerMessage}>
                {message}
              </ThemedText>
            ) : null}
          </View>
          <Pressable
            accessibilityLabel={t("common.close")}
            accessibilityRole="button"
            onPress={handleClose}
            style={({ pressed }) => [
              styles.closeButton,
              { backgroundColor: theme.backgroundElement },
              pressed && styles.pressed,
            ]}
          >
            <Icon name="x" size={18} tintColor={theme.textSecondary} />
          </Pressable>
        </View>

        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.keyboardArea}
        >
          {stepToShow === "activate" ? (
            <ScrollView
              contentContainerStyle={styles.activateContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.statusBadgeRow}>
                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: proActive ? theme.agentCyan : theme.backgroundElement },
                  ]}
                >
                  <ThemedText
                    type="smallBold"
                    style={[
                      styles.statusBadgeText,
                      { color: proActive ? theme.primaryForeground : theme.text },
                    ]}
                  >
                    {proActive ? t("pro.badge") : t("pro.freePlan")}
                  </ThemedText>
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  {proActive
                    ? t("pro.expiresAt", { date: formatLicenseExpiry(entitlement) })
                    : t("pro.statusFreeHint")}
                </ThemedText>
              </View>

              <ThemedText type="default" style={styles.activateHeroTitle}>
                {t("pro.heroTitle")}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" style={styles.heroSubtitle}>
                {t("pro.heroSubtitle")}
              </ThemedText>

              <View style={styles.activateBenefits}>
                {benefits.map((benefit, index) => (
                  <View
                    key={benefit}
                    style={[styles.benefitRow, { backgroundColor: theme.backgroundElement }]}
                  >
                    <View style={[styles.benefitIcon, { backgroundColor: theme.backgroundSelected }]}>
                      <Icon name={benefitIcons[index]} size={18} tintColor={theme.agentCyan} />
                    </View>
                    <ThemedText type="small" style={styles.benefitText}>
                      {benefit}
                    </ThemedText>
                  </View>
                ))}
              </View>

              <ThemedText type="default" style={styles.activateIntro}>
                {t("pro.activateIntro")}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" style={styles.activateHint}>
                {t("pro.renewalHint")}
              </ThemedText>

              <View
                style={[styles.codeRow, { borderColor: theme.backgroundSelected }]}
              >
                <TextInput
                  autoCapitalize="characters"
                  autoCorrect={false}
                  cursorColor={theme.text}
                  editable={!activating}
                  onChangeText={setCode}
                  onSubmitEditing={() => void handleActivate()}
                  placeholder={t("pro.codePlaceholder")}
                  placeholderTextColor={theme.textSecondary}
                  returnKeyType="done"
                  selectionColor="rgba(124, 199, 255, 0.28)"
                  style={[styles.codeInput, { color: theme.text }]}
                  value={code}
                />
                <Button
                  accessibilityRole="button"
                  accessibilityLabel={t("pro.activate")}
                  disabled={activating}
                  onPress={() => void handleActivate()}
                  size="default"
                  variant="default"
                  style={styles.activateButton}
                >
                  <ThemedText
                    type="smallBold"
                    style={[styles.activateText, { color: theme.primaryForeground }]}
                  >
                    {activating ? t("pro.activating") : t("pro.activate")}
                  </ThemedText>
                </Button>
              </View>

              {error && !activating ? (
                <ThemedText type="small" themeColor="textSecondary" style={styles.errorText}>
                  {error}
                </ThemedText>
              ) : null}
            </ScrollView>
          ) : (
            <ScrollView
              contentContainerStyle={styles.overviewContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.statusBadgeRow}>
                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: proActive ? theme.agentCyan : theme.backgroundElement },
                  ]}
                >
                  <ThemedText
                    type="smallBold"
                    style={[
                      styles.statusBadgeText,
                      { color: proActive ? theme.primaryForeground : theme.text },
                    ]}
                  >
                    {proActive ? t("pro.badge") : t("pro.freePlan")}
                  </ThemedText>
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  {proActive
                    ? t("pro.expiresAt", { date: formatLicenseExpiry(entitlement) })
                    : t("pro.statusFreeHint")}
                </ThemedText>
              </View>

              <ThemedText type="default" style={styles.heroTitle}>
                {t("pro.heroTitle")}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" style={styles.heroSubtitle}>
                {t("pro.heroSubtitle")}
              </ThemedText>

              <View style={styles.benefits}>
                {benefits.map((benefit, index) => (
                  <View
                    key={benefit}
                    style={[styles.benefitRow, { backgroundColor: theme.backgroundElement }]}
                  >
                    <View style={[styles.benefitIcon, { backgroundColor: theme.backgroundSelected }]}>
                      <Icon name={benefitIcons[index]} size={18} tintColor={theme.agentCyan} />
                    </View>
                    <ThemedText type="small" style={styles.benefitText}>
                      {benefit}
                    </ThemedText>
                  </View>
                ))}
              </View>

              <View style={styles.whitespace} />
            </ScrollView>
          )}
        </KeyboardAvoidingView>

        {stepToShow === "overview" ? (
          <View style={[styles.footer, { borderTopColor: theme.backgroundSelected }]}>
            <Button
              accessibilityRole="button"
              accessibilityLabel={t("pro.buyCard")}
              onPress={handleBuyCard}
              size="lg"
              variant="outline"
              style={styles.footerButton}
            >
              <ThemedText type="smallBold">{t("pro.buyCard")}</ThemedText>
            </Button>
            <Button
              accessibilityRole="button"
              accessibilityLabel={t("pro.activateCard")}
              onPress={openActivateStep}
              size="lg"
              variant="default"
              style={styles.footerButton}
            >
              <ThemedText
                type="smallBold"
                style={[styles.activateText, { color: theme.primaryForeground }]}
              >
                {t("pro.activateCard")}
              </ThemedText>
            </Button>
          </View>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  activateButton: {
    borderRadius: 10,
    height: 44,
    minWidth: 96,
  },
  activateBenefits: {
    flexDirection: "column",
    gap: 10,
    marginTop: 18,
  },
  activateContent: {
    flexGrow: 1,
    gap: 14,
    paddingHorizontal: 20,
    paddingTop: 24,
  },
  activateHeroTitle: {
    fontSize: 26,
    lineHeight: 34,
    marginTop: 8,
  },
  activateHint: {
    lineHeight: 18,
  },
  activateIntro: {
    fontSize: 17,
    marginTop: 6,
  },
  activateText: {},
  benefitIcon: {
    alignItems: "center",
    borderRadius: 8,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  benefitRow: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  benefitText: {
    flex: 1,
    lineHeight: 18,
  },
  benefits: {
    flexDirection: "column",
    gap: 10,
    marginTop: 24,
  },
  closeButton: {
    alignItems: "center",
    borderRadius: 20,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  codeInput: {
    flex: 1,
    fontSize: 16,
    paddingHorizontal: 4,
    paddingVertical: 0,
  },
  codeRow: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    paddingLeft: 14,
    paddingRight: 6,
  },
  errorText: {
    marginTop: 2,
  },
  footer: {
    borderTopWidth: 1,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  footerButton: {
    flex: 1,
  },
  header: {
    alignItems: "center",
    borderBottomWidth: 1,
    flexDirection: "row",
    paddingBottom: 12,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  headerMessage: {
    lineHeight: 16,
    marginTop: 2,
  },
  headerTitle: {
    fontSize: 17,
  },
  headerTitleGroup: {
    flex: 1,
    gap: 2,
  },
  heroSubtitle: {
    lineHeight: 20,
    marginTop: 10,
  },
  heroTitle: {
    fontSize: 26,
    lineHeight: 34,
    marginTop: 28,
  },
  keyboardArea: {
    flex: 1,
  },
  overviewContent: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 24,
  },
  pressed: {
    opacity: 0.62,
  },
  safeArea: {
    flex: 1,
  },
  statusBadge: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusBadgeRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  statusBadgeText: {},
  whitespace: {
    flex: 1,
    minHeight: 120,
  },
});
