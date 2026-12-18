import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, type ViewInstance } from 'react-native';

/**
 * How much of a view the keyboard covers, in pixels (0 when it's closed). Pad the bottom of the view by this.
 *
 * KeyboardAvoidingView guesses from the header height and window mode, and on Android edge-to-edge (the window
 * no longer resizes for the keyboard) it leaves the composer under the keyboard. This measures instead: where the
 * view's bottom is on screen versus where the keyboard starts, so it's right with or without a header or resize.
 */
export function useKeyboardInset() {
  const ref = useRef<ViewInstance>(null);
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(show, (e) => {
      const top = e.endCoordinates.screenY;
      const node = ref.current;
      if (!node) return setInset(e.endCoordinates.height);
      node.measureInWindow((_x, y, _w, h) => {
        // If the window already shrank for the keyboard, the view ends above it and nothing is covered.
        setInset(Math.max(0, Math.round(y + h - top)));
      });
    });
    const onHide = Keyboard.addListener(hide, () => setInset(0));
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

  return [ref, inset] as const;
}
