// The RN views for a parsed dsh-ui card. Markdown comes in as a render prop so this
// file stays out of markdown.tsx's import cycle: the message renderer owns text.
import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { t } from '../../ui/i18n.ts'
import { radius, type as typeScale, type Palette } from '../../ui/tokens.ts'
import type { DshUiDoc, DshUiItem, DshUiTone } from './dsh-ui.ts'

type RenderMarkdown = (content: string) => React.ReactNode

const toneColor = (tone: DshUiTone, p: Palette): string =>
  ({ info: p.accent, success: p.green, warning: p.star, error: p.danger })[tone]

// The same tint rule as markdown.tsx: an alpha version of an ink, for backgrounds
// that follow the theme.
function tint(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1]
  if (hex !== undefined) return `rgba(${[0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)).join(',')},${alpha})`
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(color)?.[1]?.split(',').slice(0, 3).join(',')
  return rgb !== undefined ? `rgba(${rgb},${alpha})` : color
}

export function DshUiCard({ doc, p, textColor, renderMarkdown }: { doc: DshUiDoc; p: Palette; textColor: string; renderMarkdown: RenderMarkdown }) {
  return (
    <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line, gap: doc.gap }]}>
      {doc.title !== undefined ? <Text selectable style={[typeScale.settingsRow, { color: textColor, fontWeight: '600' }]}>{doc.title}</Text> : null}
      {doc.items.map((item, index) => (
        <Item key={index} item={item} p={p} textColor={textColor} renderMarkdown={renderMarkdown} />
      ))}
    </View>
  )
}

function Item({ item, p, textColor, renderMarkdown }: { item: DshUiItem; p: Palette; textColor: string; renderMarkdown: RenderMarkdown }) {
  switch (item.type) {
    case 'text':
      return <View>{renderMarkdown(item.content)}</View>
    case 'callout': {
      const color = toneColor(item.tone, p)
      return (
        <View style={[styles.callout, { backgroundColor: tint(color, 0.09), borderLeftColor: color }]}>
          {renderMarkdown(item.content)}
        </View>
      )
    }
    case 'badge': {
      const color = toneColor(item.tone, p)
      return (
        <View style={[styles.badge, { borderColor: color, backgroundColor: tint(color, 0.1) }]}>
          <Text style={[typeScale.caption, { color, fontWeight: '600' }]}>{item.label}</Text>
        </View>
      )
    }
    case 'progress': {
      const percent = Math.max(0, Math.min(100, item.value))
      return (
        <View style={{ gap: 4 }}>
          <View style={styles.progressHead}>
            <Text style={[typeScale.caption, { color: p.ink2, flex: 1, minWidth: 0 }]}>{item.label ?? ''}</Text>
            <Text style={[typeScale.caption, { color: p.ink3, flexShrink: 0 }]}>{item.valueLabel ?? `${Math.round(percent)}%`}</Text>
          </View>
          <View style={[styles.track, { backgroundColor: p.hover }]}>
            <View style={{ width: `${percent}%`, height: '100%', borderRadius: 3, backgroundColor: p.accent }} />
          </View>
        </View>
      )
    }
    case 'list':
      return (
        <View style={{ gap: 6 }}>
          {item.items.map((entry, index) => (
            <View key={index} style={styles.listRow}>
              <Text style={[typeScale.bubble, { color: p.ink3, width: 14 }]}>•</Text>
              <View style={{ flex: 1, minWidth: 0 }}>{renderMarkdown(entry)}</View>
            </View>
          ))}
        </View>
      )
    case 'table':
      return <CardTable columns={item.columns.map(column => column.label)} rows={item.rows} p={p} textColor={textColor} />
    case 'unsupported':
      return (
        <View style={[styles.unsupported, { borderColor: p.line }]}>
          <Text style={[typeScale.caption, { color: p.ink3 }]}>{t('Unsupported card: {kind}', { kind: item.kind })}</Text>
        </View>
      )
  }
}

// Columns share the card width; a table wider than the card scrolls sideways, as the
// desktop's does.
function CardTable({ columns, rows, p, textColor }: { columns: string[]; rows: string[][]; p: Palette; textColor: string }) {
  const [width, setWidth] = useState(0)
  const cell = Math.max(88, Math.floor((width - 2) / Math.max(1, columns.length)))
  return (
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={[styles.table, { borderColor: p.line }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
        <View>
          <View style={{ flexDirection: 'row', backgroundColor: p.hover }}>
            {columns.map((label, index) => (
              <Text key={index} selectable style={[typeScale.caption, styles.cell, { width: cell, color: p.ink2, fontWeight: '600' }]}>{label}</Text>
            ))}
          </View>
          {rows.map((row, rowIndex) => (
            <View key={rowIndex} style={{ flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
              {columns.map((_, columnIndex) => (
                <Text key={columnIndex} selectable style={[typeScale.small, styles.cell, { width: cell, color: textColor }]}>{row[columnIndex] ?? ''}</Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.card, borderWidth: 1, padding: 13, marginVertical: 6, alignSelf: 'stretch' },
  callout: { borderLeftWidth: 3, borderRadius: radius.item, paddingHorizontal: 10, paddingVertical: 8 },
  badge: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3 },
  progressHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  track: { height: 6, borderRadius: 3 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  table: { borderWidth: 1, borderRadius: radius.item, overflow: 'hidden' },
  cell: { paddingHorizontal: 9, paddingVertical: 7 },
  unsupported: { borderWidth: 1, borderStyle: 'dashed', borderRadius: radius.item, paddingHorizontal: 10, paddingVertical: 8 },
})
