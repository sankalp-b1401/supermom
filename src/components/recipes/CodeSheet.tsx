import { router } from 'expo-router';
import { Link2 } from 'lucide-react-native';
import { useState } from 'react';

import { Art, Button, Input, Sheet } from '@/components/ui';
import { readCode } from '@/lib/share';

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
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Redeem an invitation"
      footer={<Button title="View shared recipe" onPress={open} disabled={!text.trim()} fullWidth />}>
      <Art name="envelope" size={134} style={{ alignSelf: 'center' }} />
      <Input
        label="Paste a code or link"
        icon={Link2}
        value={text}
        onChangeText={(t) => {
          setText(t);
          setError(undefined);
        }}
        error={error}
        placeholder="7kPw3xRq"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={open}
      />
    </Sheet>
  );
}
