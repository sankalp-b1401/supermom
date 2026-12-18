import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Input, Sheet } from '@/components/ui';
import { readCode } from '@/lib/share';
import { spacing } from '@/theme/tokens';

/** For when a shared link doesn't open the app: type the code, or paste the whole message. */
export function CodeSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const open = () => {
    const code = readCode(text);
    if (!code) return setError('A code has 8 letters and numbers, like 7kPw3xRq. Capitals matter.');
    setText('');
    onClose();
    router.push({ pathname: '/r/[code]', params: { code } });
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Open a shared recipe">
      <View style={{ gap: spacing.md }}>
        <Input
          label="Code or link"
          value={text}
          onChangeText={(t) => {
            setText(t);
            setError(undefined);
          }}
          error={error}
          placeholder="7kPw3xRq"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          returnKeyType="go"
          onSubmitEditing={open}
        />
        <Button title="See the recipe" onPress={open} disabled={!text.trim()} fullWidth />
      </View>
    </Sheet>
  );
}
