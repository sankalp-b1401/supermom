import { radii } from '@/theme/tokens';

import { CHAT } from './Bubble';

/** The white box every card in the chat sits in, lined up with Supermom's bubbles. */
export const cardBox = {
  alignSelf: 'flex-start',
  width: '84%',
  marginLeft: 8,
  marginTop: 3,
  borderRadius: radii.md,
  backgroundColor: CHAT.agent,
  shadowColor: '#000',
  shadowOpacity: 0.06,
  shadowRadius: 1,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
} as const;
