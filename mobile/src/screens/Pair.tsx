import { CameraView, useCameraPermissions } from 'expo-camera'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { parsePairingUri } from '../../../link/src/index.ts'
import { openLink } from '../connection.ts'
import { addComputer, type PhoneIdentity, type SavedComputer } from '../store.ts'
import { errorText } from '../team/link.ts'
import { t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'
import { DshUiCard } from './chat/dsh-ui-card.tsx'
import { parseDshUi } from './chat/dsh-ui.ts'
import { Markdown } from './chat/markdown.tsx'

// Dev preview: the renderer is only reachable through a live chat otherwise, and a
// phone build needs a computer to pair with before it can show a message.
const PREVIEW_ENABLED = process.env.EXPO_PUBLIC_DSBOT_PREVIEW === '1'
const SAMPLE_CARD = {
  title: '模型额度 · 02:00 自动刷新的真实余量',
  gap: 12,
  items: [
    { type: 'callout', tone: 'info', content: '**两种看法现在就有**：①随时问我，我读每小时自动报告；②自己开 `任务标准规范规则/状态/relay-usage/report.md`（每小时重写，全部真实读数、不做假数）。' },
    { type: 'table', columns: [{ key: 'a', label: 'flash 那族（工程师等在用）' }, { key: 'b', label: '还剩' }, { key: 'c', label: '估算见底' }], rows: [['一线渠道 ×2（#129 那批）', '29%', '≈2.1 天'], ['三线渠道 ×1（#132 那批）', '1%', '≈0.3 天']] },
    { type: 'badge', tone: 'success', label: '刷新正常' },
    { type: 'progress', label: '今晚已用', percent: 62, valueLabel: '62%' },
    { type: 'text', content: '**明早的选项卡里加上这项**，你点一下我就派活。' },
  ],
}

export function Pair({ identity, offer, onPaired, onCancel }: { identity: PhoneIdentity; offer?: string | null; onPaired: (computer: SavedComputer) => void; onCancel?: () => void }) {
  const { p } = useTheme()
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  const busyRef = useRef(false)

  const pair = useCallback(async (uri: string) => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setError(null)
    try {
      const offer = parsePairingUri(uri.trim())
      const client = await openLink(offer, identity, offer.code)
      await client.close()
      onPaired(await addComputer(offer))
    } catch (failure) { setError(errorText(failure)) }
    finally { busyRef.current = false; setBusy(false) }
  }, [identity, onPaired])

  useEffect(() => {
    if (offer === null || offer === undefined) return
    setLink(offer)
    void pair(offer)
  }, [offer, pair])

  const doc = parseDshUi(JSON.stringify(SAMPLE_CARD))

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, backgroundColor: p.main }}>
      <ScrollView contentContainerStyle={[styles.center, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
        <Text style={[typeScale.largeTitle, { color: p.ink, textAlign: 'center' }]}>{t('Pair with your computer')}</Text>
        <Text style={[typeScale.settingsRow, { color: p.ink2, marginTop: 12, textAlign: 'center' }]}>{t('On the computer, open DS Bot, go to Settings → Phone and show a QR code. Then scan it here.')}</Text>
        <View style={[styles.camera, { backgroundColor: p.sidebar, borderColor: p.line }]}>
          {permission?.granted
            ? <CameraView style={StyleSheet.absoluteFill} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={busy ? undefined : ({ data }) => void pair(data)} />
            : <Pressable accessibilityRole="button" onPress={() => void requestPermission()} style={[styles.button, { backgroundColor: p.accent }]}>
                <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t('Use the camera')}</Text>
              </Pressable>}
        </View>
        <Text style={[typeScale.settingsRow, { color: p.ink2, marginTop: 16, textAlign: 'center' }]}>{t('No camera? Paste the pairing link.')}</Text>
        <View style={styles.pairRow}>
          <TextInput value={link} onChangeText={setLink} placeholder="dsbot://pair?…" placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false}
            returnKeyType="go" onSubmitEditing={() => { if (link.trim() !== '') void pair(link) }}
            style={[styles.input, { color: p.ink, backgroundColor: p.hover }]} accessibilityLabel={t('Pairing link')} />
          <Pressable accessibilityRole="button" disabled={busy || link.trim() === ''} onPress={() => void pair(link)}
            style={[styles.button, { backgroundColor: p.accent, opacity: busy || link.trim() === '' ? 0.35 : 1 }]}>
            <Text style={[typeScale.settingsRow, { color: p.accentInk, fontWeight: '600' }]}>{t('Pair')}</Text>
          </Pressable>
        </View>
        {busy ? <ActivityIndicator style={{ marginTop: 20 }} color={p.accent} /> : null}
        {error ? <Text style={[typeScale.settingsRow, { color: p.danger, marginTop: 12, textAlign: 'center' }]} accessibilityRole="alert">{error}</Text> : null}
        {onCancel !== undefined ? (
          <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={8} style={{ marginTop: 20, minHeight: 44, justifyContent: 'center' }}>
            <Text style={[typeScale.settingsRow, { color: p.ink2 }]}>{t('Cancel')}</Text>
          </Pressable>
        ) : null}
        {PREVIEW_ENABLED ? (
          <Pressable accessibilityRole="button" onPress={() => setPreview(true)} hitSlop={8} style={{ marginTop: 16, minHeight: 44, justifyContent: 'center' }}>
            <Text style={[typeScale.settingsRow, { color: p.ink3 }]}>dsh-ui preview (dev)</Text>
          </Pressable>
        ) : null}
      </ScrollView>
      <Modal visible={preview} animationType="slide" onRequestClose={() => setPreview(false)}>
        <View style={{ flex: 1, backgroundColor: p.main }}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 32, gap: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[typeScale.largeTitle, { color: p.ink, flex: 1 }]}>dsh-ui preview</Text>
              <Pressable accessibilityRole="button" onPress={() => setPreview(false)} hitSlop={10}>
                <Text style={[typeScale.settingsRow, { color: p.accent }]}>{t('Done')}</Text>
              </Pressable>
            </View>
            {doc !== undefined ? <DshUiCard doc={doc} p={p} textColor={p.ink} renderMarkdown={content => <Markdown text={content} p={p} textColor={p.ink} />} /> : null}
            <Text style={[typeScale.settingsRow, { color: p.ink2 }]}>Bad JSON keeps the fence as code:</Text>
            <Markdown text={'```dsh-ui\n{"items":[}\n```'} p={p} textColor={p.ink} />
          </ScrollView>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  camera: { marginTop: 20, width: 260, height: 260, maxWidth: '100%', borderRadius: radius.card, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  pairRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, alignSelf: 'stretch' },
  input: { flex: 1, minHeight: 44, borderRadius: radius.input, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  button: { minHeight: 44, borderRadius: radius.pill, paddingHorizontal: 18, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
})
