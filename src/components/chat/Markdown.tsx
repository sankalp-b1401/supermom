import { Fragment, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

/**
 * The small slice of markdown Supermom writes (system prompt: "brief markdown, no headings, no tables"):
 * paragraphs, "- " and "1. " lists, **bold**, *italic* and `code`. Headings, if one slips through, show as bold.
 * Works on a reply that is still streaming: an unclosed ** just shows as text until its partner arrives.
 */
export function Markdown({ text }: { text: string }) {
  const blocks = toBlocks(text);
  return (
    <View style={styles.wrap}>
      {blocks.map((b, i) =>
        b.kind === 'p' ? (
          <Text key={i}>{inline(b.text)}</Text>
        ) : (
          <View key={i} style={styles.list}>
            {b.items.map((item, n) => (
              <View key={n} style={styles.item}>
                <Text style={styles.bullet}>{b.kind === 'ol' ? `${item.n}.` : '•'}</Text>
                <Text style={styles.itemText}>{inline(item.text)}</Text>
              </View>
            ))}
          </View>
        ),
      )}
    </View>
  );
}

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'ul' | 'ol'; items: { n: number; text: string }[] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*(\d+)[.)]\s+(.*)$/;

export function toBlocks(text: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', text: para.join('\n') });
    para = [];
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/^#{1,6}\s+(.*)$/, '**$1**');
    const b = BULLET.exec(line);
    const o = NUMBER.exec(line);
    if (b || o) {
      flush();
      const kind = b ? 'ul' : 'ol';
      const item = b ? { n: 0, text: b[1] } : { n: Number(o![1]), text: o![2] };
      const last = out[out.length - 1];
      if (last && last.kind === kind) last.items.push(item);
      else out.push({ kind, items: [item] });
    } else if (!line.trim()) {
      flush();
    } else {
      const last = out[out.length - 1];
      // An indented line right after a list item continues that item.
      if (!para.length && last && last.kind !== 'p' && /^\s{2,}\S/.test(raw)) {
        last.items[last.items.length - 1].text += ' ' + line.trim();
      } else {
        para.push(line);
      }
    }
  }
  flush();
  return out;
}

const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/g;

export function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__')))
      return (
        <Text key={i} style={styles.bold}>
          {part.slice(2, -2)}
        </Text>
      );
    if (part.startsWith('`') && part.endsWith('`'))
      return (
        <Text key={i} style={styles.code}>
          {part.slice(1, -1)}
        </Text>
      );
    if (part.length > 2 && ((part.startsWith('*') && part.endsWith('*')) || (part.startsWith('_') && part.endsWith('_'))))
      return (
        <Text key={i} style={styles.italic}>
          {part.slice(1, -1)}
        </Text>
      );
    return <Fragment key={i}>{part}</Fragment>;
  });
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  list: { gap: 3 },
  item: { flexDirection: 'row', gap: 6, paddingRight: spacing.xs },
  bullet: { minWidth: 12, color: colors.maroon },
  itemText: { flexShrink: 1 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  code: { fontFamily: 'monospace', backgroundColor: colors.cream2 },
});
